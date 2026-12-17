// What `ensure` does, planned apart from the world: from what the pack holds and what the landing chest holds, the
// takes and crafts that bring a pickaxe, torches or food up to what a strip needs, and what is still missing after.
// Pure, so it is tested without a world. No search and no recursion: one fixed route per thing, the chest first, then
// one craft from what is on hand. Making the whole chain from nothing (logs to planks to sticks to a pickaxe to ingots)
// is the planner of roadmap 0.8.8, not this.

export type Counts = Record<string, number>;
export type Step = { do: "take" | "craft"; item: string; count: number };
export type EnsureWhat = "pickaxe" | "sword" | "torches" | "food" | "kit";
export const ENSURE_WHATS: readonly EnsureWhat[] = ["pickaxe", "sword", "torches", "food", "kit"];

export const GOOD_LEFT = 30; // percent of its life a pickaxe has left to count as one to dig with
export const KEEP_TORCHES = 16; // what a strip carries (make_mine puts only what is over this in the landing chest)
export const KEEP_FOOD = 16;
export const KIT_PICKS = 2; // the one in hand and a spare
export const MAX_PICKS = 4;
export const STICK_RESERVE = 2; // torches never use the last sticks: they are a pickaxe

// best first: what a pickaxe taken from the chest may be
export const PICK_TIERS = ["netherite_pickaxe", "diamond_pickaxe", "iron_pickaxe", "stone_pickaxe"];
// the same for a sword; a wooden one is not worth a slot or a take
export const SWORD_TIERS = ["netherite_sword", "diamond_sword", "iron_sword", "stone_sword"];
// what a stone pickaxe is made of: the recipes take any one of these three
const STONE_KINDS = ["cobblestone", "cobbled_deepslate", "blackstone"];
const FUELS = ["coal", "charcoal"];

export interface Part {
  what: Exclude<EnsureWhat, "kit">;
  steps: Step[];
  lacks: Counts; // what it still lacks once the steps are done, by item (food as a count of items)
}

const isPlanks = (name: string): boolean => name.endsWith("_planks");
// the planks a log makes: oak_log, stripped_oak_log and oak_wood are oak, a crimson stem is crimson
const LOG_OF = /^(?:stripped_)?(.+)_(?:log|wood|stem|hyphae)$/;
const planksOf = (log: string): string | null => {
  const wood = LOG_OF.exec(log)?.[1];
  return wood ? `${wood}_planks` : null;
};

// the pack and the chest as the plan goes: each take and craft moves counts here so the next part plans on the rest
class Stock {
  readonly pack: Counts;
  readonly chest: Counts;
  steps: Step[] = [];

  constructor(pack: Counts, chest: Counts) {
    this.pack = { ...pack };
    this.chest = { ...chest };
  }

  held = (item: string): number => this.pack[item] ?? 0;
  total = (item: string): number => this.held(item) + (this.chest[item] ?? 0);

  // up to n of the item out of the chest
  take(item: string, n: number): number {
    const k = Math.min(n, this.chest[item] ?? 0);
    if (k <= 0) return 0;
    this.chest[item] -= k;
    this.pack[item] = this.held(item) + k;
    this.steps.push({ do: "take", item, count: k });
    return k;
  }

  // the pack holds n of it, taking the difference from the chest; what is still short
  need(item: string, n: number): number {
    const short = n - this.held(item);
    if (short > 0) this.take(item, short);
    return Math.max(0, n - this.held(item));
  }

  // a craft that turns `uses` into `makes` of the item
  craft(item: string, count: number, uses: Counts, makes: number): void {
    for (const [k, n] of Object.entries(uses)) this.pack[k] = this.held(k) - n;
    this.pack[item] = this.held(item) + makes;
    this.steps.push({ do: "craft", item, count });
  }

  fork(): Stock {
    return new Stock(this.pack, this.chest);
  }

  // the kind of planks it can reach the most of, those held plus four a log of the same wood (kinds do not mix in a
  // recipe), and the log that makes them
  planksReach(): { name: string; n: number; log: string | null } {
    const kinds = new Map<string, { n: number; log: string | null; logs: number }>();
    const of = (name: string) => kinds.get(name) ?? kinds.set(name, { n: 0, log: null, logs: 0 }).get(name)!;
    for (const [name, held] of Object.entries(this.pack)) {
      if (held <= 0) continue;
      if (isPlanks(name)) of(name).n += held;
      const kind = planksOf(name);
      if (kind && held > of(kind).logs) {
        of(kind).log = name;
        of(kind).logs = held;
      }
    }
    let best = { name: "", n: 0, log: null as string | null };
    for (const [name, k] of kinds) {
      const n = k.n + 4 * k.logs;
      if (n > best.n) best = { name, n, log: k.log };
    }
    return best;
  }

  // planks of this kind made from logs until the pack holds n of them (what planksReach counted on)
  makePlanks(name: string, n: number, log: string | null): void {
    const short = n - this.held(name);
    if (short <= 0 || !log) return;
    const crafts = Math.ceil(short / 4);
    this.craft(name, crafts * 4, { [log]: crafts }, crafts * 4);
  }

  // the one of these it has the most of, counting the chest
  most(items: readonly string[]): string {
    return [...items].sort((a, b) => this.total(b) - this.total(a))[0];
  }
}

// sticks made from planks (two planks, four sticks), the planks from logs when it has none, as many as it can reach up
// to `n` rounded up to a craft; how many of the n it could not make
function makeSticks(s: Stock, n: number): number {
  const best = s.planksReach();
  const crafts = Math.min(Math.ceil(n / 4), Math.floor(best.n / 2));
  if (crafts <= 0) return n;
  s.makePlanks(best.name, 2 * crafts, best.log);
  s.craft("stick", crafts * 4, { [best.name]: 2 * crafts }, 4 * crafts);
  return Math.max(0, n - crafts * 4);
}

// sticks to hold n of: from the chest, else made. What is still short.
function sticksFor(s: Stock, n: number): number {
  const short = s.need("stick", n);
  return short <= 0 ? 0 : makeSticks(s, short);
}

// one more pickaxe from the chest, else crafted: iron from three ingots if it has them, else stone from three of a
// cobble kind, with two sticks either way. Lacks are told before any step is made.
function onePickaxe(s: Stock): Counts {
  const taken = PICK_TIERS.find((t) => (s.chest[t] ?? 0) > 0);
  if (taken) {
    s.take(taken, 1);
    return {};
  }
  const iron = s.total("iron_ingot") >= 3;
  const stone = s.most(STONE_KINDS);
  const material = iron ? "iron_ingot" : stone;
  const lacks: Counts = {};
  if (!iron && s.total(stone) < 3) lacks.cobblestone = 3 - s.total(stone);
  const sticks = s.total("stick");
  if (sticks < 2 && sticksFor(s.fork(), 2) > 0) lacks.stick = 2 - sticks;
  if (Object.keys(lacks).length > 0) return lacks;

  s.need(material, 3);
  sticksFor(s, 2);
  s.craft(iron ? "iron_pickaxe" : "stone_pickaxe", 1, { [material]: 3, stick: 2 }, 1);
  return {};
}

// one sword with life left, so the body can fight what it would otherwise run from: from the chest, else crafted (iron
// from two ingots, else stone from two of a cobble kind, one stick either way). Lacks are told before any step is made.
function oneSword(s: Stock): Counts {
  const taken = SWORD_TIERS.find((t) => (s.chest[t] ?? 0) > 0);
  if (taken) {
    s.take(taken, 1);
    return {};
  }
  const iron = s.total("iron_ingot") >= 2;
  const stone = s.most(STONE_KINDS);
  const material = iron ? "iron_ingot" : stone;
  const lacks: Counts = {};
  if (!iron && s.total(stone) < 2) lacks.cobblestone = 2 - s.total(stone);
  const sticks = s.total("stick");
  if (sticks < 1 && sticksFor(s.fork(), 1) > 0) lacks.stick = 1;
  if (Object.keys(lacks).length > 0) return lacks;

  s.need(material, 2);
  sticksFor(s, 1);
  s.craft(iron ? "iron_sword" : "stone_sword", 1, { [material]: 2, stick: 1 }, 1);
  return {};
}

// pickaxes to hold `want` that have life left; `good` is how many it carries now. What it still lacks, by item.
function pickaxesIn(s: Stock, want: number, good: number): Counts {
  const lacks: Counts = {};
  for (let i = good; i < Math.min(MAX_PICKS, Math.max(1, want)); i++) {
    const short = onePickaxe(s);
    if (Object.keys(short).length === 0) continue;
    Object.assign(lacks, short);
    break;
  }
  return lacks;
}

// torches to carry `want`: from the chest, then crafted from coal or charcoal and sticks (a craft makes four), never
// into the sticks a pickaxe needs
function torchesIn(s: Stock, want: number): Counts {
  const lacks: Counts = {};
  const need = want - s.held("torch");
  if (need <= 0) return lacks;
  const rest = need - s.take("torch", need);
  if (rest <= 0) return lacks;

  const crafts = Math.ceil(rest / 4);
  const fuel = s.most(FUELS);
  const spare = (): number => Math.max(0, s.total("stick") - STICK_RESERVE);
  // sticks a torch lacks are made from planks or logs, but not past what it can make
  if (spare() < crafts && s.total(fuel) > 0) makeSticks(s, Math.min(crafts, s.total(fuel)) - spare());
  const free = spare();
  const fuels = s.total(fuel);
  const can = Math.min(crafts, fuels, free);
  if (can > 0) {
    s.need(fuel, can);
    s.need("stick", can);
    s.craft("torch", can * 4, { [fuel]: can, stick: can }, can * 4);
  }
  if (can < crafts) {
    if (fuels < crafts) lacks.coal = crafts - fuels;
    // with no coal nothing was made, so sticks are only a lack when the wood for them is not there either
    if (free < crafts && (fuels > 0 || makeSticks(s.fork(), crafts - free) > 0)) lacks.stick = crafts - free;
  }
  return lacks;
}

// food to carry `want` items, best first from the chest; `foods` is the edible items by food points
function foodIn(s: Stock, want: number, foods: Record<string, number>): Counts {
  let have = Object.keys(foods).reduce((n, f) => n + s.held(f), 0);
  const chestFoods = Object.keys(foods)
    .filter((f) => (s.chest[f] ?? 0) > 0)
    .sort((a, b) => foods[b] - foods[a]);
  for (const f of chestFoods) {
    if (have >= want) break;
    have += s.take(f, want - have);
  }
  return have >= want ? {} : { food: want - have };
}

export interface EnsureInput {
  what: EnsureWhat;
  count?: number;
  pack: Counts; // everything it carries by name
  chest: Counts; // what the landing chest holds
  good: number; // pickaxes it carries with GOOD_LEFT percent or more left
  swords?: number; // swords it carries with GOOD_LEFT percent or more left
  foods: Record<string, number>; // edible items by food points
}

// The parts to run, in order. A kit is the pickaxes first (they keep their sticks), then a sword, then the torches, then the food, each
// planned on what the one before leaves in the pack and the chest, so no ingot or stick is counted twice.
export function planEnsure(i: EnsureInput): Part[] {
  const s = new Stock(i.pack, i.chest);
  const parts: Part[] = [];
  const part = (what: Part["what"], run: () => Counts): void => {
    const from = s.steps.length;
    const lacks = run();
    parts.push({ what, steps: s.steps.slice(from), lacks });
  };
  const all = i.what === "kit";
  if (all || i.what === "pickaxe") part("pickaxe", () => pickaxesIn(s, all ? KIT_PICKS : (i.count ?? 1), i.good));
  if (all || i.what === "sword") part("sword", () => ((i.swords ?? 0) > 0 ? {} : oneSword(s)));
  if (all || i.what === "torches") part("torches", () => torchesIn(s, Math.min(64, Math.max(1, all ? KEEP_TORCHES : (i.count ?? KEEP_TORCHES)))));
  if (all || i.what === "food") part("food", () => foodIn(s, Math.min(64, Math.max(1, all ? KEEP_FOOD : (i.count ?? KEEP_FOOD))), i.foods));
  return parts;
}

const label = (k: string) => (k === "food" ? "food" : k.replace(/_/g, " "));

// "short of cobblestone and stick", for the ending's detail
export function lacksWords(lacks: Counts): string {
  const names = Object.keys(lacks).map(label);
  return names.length === 0 ? "" : `short of ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}`;
}
