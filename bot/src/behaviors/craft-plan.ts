// Recipes in words, and which one a craft uses. The registry has one recipe per kind of wood for
// everything made of planks, so choosing between them is most of the work. Pure and tested.

export type Counts = Record<string, number>;
export type Held = (name: string) => number;

export interface RecipeLite {
  table: boolean; // needs a crafting table (3x3)
  makes: number; // items per craft
  needs: Counts; // ingredients for one craft
}

export const MAX_CRAFT = 64;

// what an unfit recipe is judged on when nothing says otherwise: the plain, common ingredients
const PREFER = ["oak_planks", "oak_log", "cobblestone", "coal", "iron_ingot"];

export const isPlanks = (name: string): boolean => name.endsWith("_planks");

// how many crafts it takes to make `wanted` items
export const craftsFor = (wanted: number, makes: number): number => Math.ceil(wanted / makes);

export function shortOf(r: RecipeLite, held: Held, times = 1): Counts {
  const out: Counts = {};
  for (const [name, n] of Object.entries(r.needs)) {
    const lack = n * times - held(name);
    if (lack > 0) out[name] = lack;
  }
  return out;
}

const total = (c: Counts) => Object.values(c).reduce((a, b) => a + b, 0);
const liked = (r: RecipeLite) => Object.keys(r.needs).filter((n) => PREFER.includes(n)).length;

// Recipes best first for a craft of `times` batches: the ones the held items cover (no table first), then the least short,
// the plain materials before the exotic, then the cheapest.
export function rankRecipes<R extends RecipeLite>(recipes: readonly R[], held: Held, times = 1): R[] {
  const covered = recipes.filter((r) => total(shortOf(r, held, times)) === 0);
  const rest = recipes
    .filter((r) => !covered.includes(r))
    .map((r, i) => ({ r, i, lack: total(shortOf(r, held, times)) }))
    .sort((a, b) => a.lack - b.lack || liked(b.r) - liked(a.r) || total(a.r.needs) - total(b.r.needs) || a.i - b.i)
    .map((x) => x.r);
  return [...covered.filter((r) => !r.table), ...covered.filter((r) => r.table), ...rest];
}

// The recipe a craft of `times` batches uses: the first that is covered by what is held (one that
// needs no table first, since it can be made anywhere), else the one that is the least short. `fits`
// says whether the held items cover it.
export function pickRecipe(recipes: readonly RecipeLite[], held: Held, times = 1): { recipe: RecipeLite; fits: boolean } | null {
  if (recipes.length === 0) return null;
  const [first] = rankRecipes(recipes, held, times);
  return { recipe: first, fits: total(shortOf(first, held, times)) === 0 };
}

// An unfit recipe is told as the recipe for any wood: the kinds of planks are interchangeable, so
// naming one of them would be wrong for most players. `bestPlanks` is the most it holds of one kind.
export function describe(item: string, pick: { recipe: RecipeLite; fits: boolean }, held: Held, bestPlanks: number, times = 1) {
  const { recipe } = pick;
  const generic = !pick.fits && Object.keys(recipe.needs).some(isPlanks);
  const name = (n: string) => (generic && isPlanks(n) ? "planks" : n);
  const needs: Counts = {};
  for (const [n, c] of Object.entries(recipe.needs)) needs[name(n)] = (needs[name(n)] ?? 0) + c;
  const have: Counts = {};
  for (const n of Object.keys(needs)) have[n] = n === "planks" && generic ? bestPlanks : held(n);
  const missing: Counts = {};
  for (const [n, c] of Object.entries(needs)) if (c * times > have[n]) missing[n] = c * times - have[n];
  return { item, makes: recipe.makes, needs, table: recipe.table, have, missing };
}

// ---- the chain: what is made on the way ----

// the intermediates a craft makes for itself when the pack holds what they come from: logs to planks, planks to sticks,
// a table from planks, a furnace from stone. Everything else (ingots, ore, wool) is what the body has or has not.
export const chainable = (name: string): boolean => isPlanks(name) || name === "stick" || name === "crafting_table" || name === "furnace";

export type RecipesFor = (item: string) => readonly RecipeLite[];
export interface ChainStep {
  item: string;
  count: number; // items to ask the craft for (a whole number of batches)
}
export interface Chain {
  recipe: RecipeLite | null; // the recipe of the item the steps lead up to
  steps: ChainStep[]; // the crafts to make first, in order; the item's own craft is not among them
  lacks: Counts; // what cannot be reached, by item (any kind of planks as "planks"); empty when it can all be made
}

const DEPTH = 4;

// the pack as the plan goes: what is held plus what the steps made and used so far
class Sim {
  delta: Counts = {};
  steps: ChainStep[] = [];
  constructor(readonly held: Held) {}
  have = (name: string): number => this.held(name) + (this.delta[name] ?? 0);
  add(name: string, n: number): void {
    this.delta[name] = (this.delta[name] ?? 0) + n;
  }
  fork(): Sim {
    const s = new Sim(this.held);
    s.delta = { ...this.delta };
    s.steps = [...this.steps];
    return s;
  }
}

// makes the sim hold `n` of an intermediate, crafting it if need be; false (and the sim untouched) when it cannot
function provide(sim: Sim, name: string, n: number, recipesFor: RecipesFor, depth: number): boolean {
  const short = n - sim.have(name);
  if (short <= 0) return true;
  if (!chainable(name) || depth <= 0) return false;
  const all = recipesFor(name);
  const held = (n: string): number => sim.have(n);
  for (const r of rankRecipes(all, held, craftsFor(short, all[0]?.makes ?? 1))) {
    const trial = sim.fork();
    const times = craftsFor(short, r.makes);
    if (!provideNeeds(trial, r, times, recipesFor, depth - 1, null)) continue;
    trial.add(name, r.makes * times);
    trial.steps.push({ item: name, count: r.makes * times });
    sim.delta = trial.delta;
    sim.steps = trial.steps;
    return true;
  }
  return false;
}

// holds every ingredient of `times` batches and sets them aside; what is missing goes into `lacks` when given
function provideNeeds(sim: Sim, r: RecipeLite, times: number, recipesFor: RecipesFor, depth: number, lacks: Counts | null): boolean {
  let all = true;
  for (const [name, per] of Object.entries(r.needs)) {
    const n = per * times;
    if (provide(sim, name, n, recipesFor, depth)) sim.add(name, -n);
    else {
      all = false;
      if (lacks) lacks[name] = (lacks[name] ?? 0) + Math.max(0, n - sim.have(name));
    }
  }
  return all;
}

// two crafts of one item in a row are one craft of both counts
const merged = (steps: ChainStep[]): ChainStep[] =>
  steps.reduce<ChainStep[]>((out, s) => {
    const last = out[out.length - 1];
    if (last?.item === s.item) last.count += s.count;
    else out.push({ ...s });
    return out;
  }, []);

const generic = (c: Counts): Counts => {
  const out: Counts = {};
  for (const [n, v] of Object.entries(c)) out[isPlanks(n) ? "planks" : n] = (out[isPlanks(n) ? "planks" : n] ?? 0) + v;
  return out;
};

// The crafts that make `item` possible from what is held: `wanted` items of it, whatever recipe is easiest to reach. With
// `table` a crafting table is made first (it takes planks too). When the item cannot be reached `lacks` says what is
// short, taking the recipe that is the least short.
export function planChain(item: string, wanted: number, held: Held, recipesFor: RecipesFor, table = false): Chain {
  const recipes = recipesFor(item);
  if (recipes.length === 0) return { recipe: null, steps: [], lacks: {} };
  let best: Chain | null = null;
  let bestLack = Infinity;
  const times0 = craftsFor(wanted, recipes[0].makes);
  for (const r of rankRecipes(recipes, held, times0)) {
    const sim = new Sim(held);
    const lacks: Counts = {};
    if (table && !provide(sim, "crafting_table", 1, recipesFor, DEPTH)) lacks.crafting_table = 1;
    else if (table) sim.add("crafting_table", -1);
    provideNeeds(sim, r, craftsFor(wanted, r.makes), recipesFor, DEPTH, lacks);
    const lack = total(lacks);
    if (lack === 0) return { recipe: r, steps: merged(sim.steps), lacks: {} };
    if (lack < bestLack) {
      bestLack = lack;
      best = { recipe: r, steps: [], lacks: generic(lacks) };
    }
  }
  return best!;
}
