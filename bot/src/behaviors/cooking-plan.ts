// What a furnace run is, planned apart from the world: what an item turns into, how long it takes, what fuel to put in
// and how much. The tables are the game's own (cooking-table.ts, generated from the server jar). Pure and tested.
import { BURNS, SMELTS } from "./cooking-table";

export const COOK_MAX = 64; // items in one run: one stack of input
export const WAIT_SLACK_MS = 15_000; // for the furnace to start and the last item to come out
const TICK_MS = 50;

export type Counts = (name: string) => number;
export type CookFail = { ok: false; reason: "none_held" | "no_recipe" | "refused" | "no_fuel"; detail: string };
export type CookPlan = {
  ok: true;
  input: string;
  result: string;
  count: number;
  ticksEach: number;
  fuel: { item: string; count: number };
  waitMs: number;
};

export const recipeOf = (input: string): { result: string; ticks: number } | null => {
  const r = SMELTS[input];
  return r ? { result: r[0], ticks: r[1] } : null;
};

// what a furnace turns into something: the names a mind may ask for
export const isSmeltable = (item: string): boolean => item in SMELTS;

// tools and armour melt to nuggets in the game's data; the body never melts what it works with
const GEAR = /_(pickaxe|axe|shovel|hoe|sword|spear|helmet|chestplate|leggings|boots|horse_armor|nautilus_armor)$/;

// the only fuel it puts in: coal and charcoal, planks and plain logs. Everything else that burns (sticks, tools, boats,
// signs, a crafting table, wool) is something it keeps or builds with
export const FUELS = /^(coal|charcoal|[a-z_]+_planks|(?!stripped_)[a-z_]+_log)$/;
export const burnTicks = (item: string): number => (FUELS.test(item) ? (BURNS[item] ?? 0) : 0);

// coal and charcoal first, then planks, then logs (a log is a plank source); a mind that wants another says `fuel`
const rank = (item: string): number => (item === "charcoal" ? 0 : item === "coal" ? 1 : item.endsWith("_planks") ? 2 : 3);

// how many of a fuel it takes to cook `items` of something that takes `ticksEach`
export const fuelFor = (fuel: string, items: number, ticksEach: number): number => Math.ceil((items * ticksEach) / (burnTicks(fuel) || Infinity));

export const waitMs = (items: number, ticksEach: number): number => items * ticksEach * TICK_MS + WAIT_SLACK_MS;

export interface CookAsk {
  item: string;
  count?: number;
  fuel?: string; // a fuel the mind chose
  held: Counts;
  names: readonly string[]; // what the pack holds, any order
  lockedFuel?: string | null; // a furnace whose fuel slot holds this: only it can be added
  stackOf?: (item: string) => number;
}

// The run for `item`, or why not. `count` is cut to what it holds and to one stack; it never fails for holding less than asked.
export function planCook(a: CookAsk): CookPlan | CookFail {
  const recipe = recipeOf(a.item);
  if (!recipe) {
    const from = Object.entries(SMELTS).find(([, [result]]) => result === a.item)?.[0];
    return { ok: false, reason: "no_recipe", detail: from ? `${a.item.replace(/_/g, " ")} is what a furnace makes: give it ${from.replace(/_/g, " ")}` : "a furnace does not cook that" };
  }
  if (GEAR.test(a.item)) return { ok: false, reason: "refused", detail: "it will not melt its own gear down" };
  const held = a.held(a.item);
  if (held <= 0) return { ok: false, reason: "none_held", detail: "it holds none of that" };
  const count = Math.min(a.count ?? COOK_MAX, held, a.stackOf?.(a.item) ?? COOK_MAX, COOK_MAX);

  const candidates = a.fuel ? [a.fuel] : [...new Set(a.names)].filter((n) => burnTicks(n) > 0).sort((x, y) => rank(x) - rank(y) || x.localeCompare(y));
  if (a.fuel && burnTicks(a.fuel) === 0) return { ok: false, reason: "refused", detail: "it only burns coal, charcoal, planks and logs" };
  for (const f of candidates) {
    if (f === a.item) continue; // not the thing it is cooking
    if (a.lockedFuel && f !== a.lockedFuel) continue;
    const need = fuelFor(f, count, recipe.ticks);
    if (a.held(f) >= need) return { ok: true, input: a.item, result: recipe.result, count, ticksEach: recipe.ticks, fuel: { item: f, count: need }, waitMs: waitMs(count, recipe.ticks) };
  }
  return { ok: false, reason: "no_fuel", detail: a.fuel ? "it has too little of that fuel for this" : "it holds no fuel enough for this: coal, charcoal, planks or logs" };
}
