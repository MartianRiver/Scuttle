// The one question every world change asks first: may the body break or place this? Pure, over a `World` the
// caller reads (names, zones, grants); gate.ts is the live adapter and the doors in collect.ts, movement.ts and
// place-block.ts call it again at the moment of the change. The first refusal wins, in this order: unknown,
// physical, provenance, made radius, zones, then what only a place has to pass.
import { enclosureAt } from "./enclosure";
import type { LedgerCell } from "./ledger-codec";
import {
  fallingWhy,
  isFalling,
  isLiquid,
  isMade,
  BUILD_HEIGHT,
  MADE_RADIUS,
  SIX,
  standOk,
  type NameAt,
  type Pos,
} from "./block-rules";

export type Kind = "dig" | "place" | "use";
// what an item used on a block does: tills the ground, puts a crop in farmland, or feeds a crop bone meal
export type UseKind = "till" | "plant" | "bonemeal";
export type Op = {
  kind: Kind;
  pos: Pos; // the cell that changes: the block dug, or the cell filled
  block?: string; // place: what goes there
  against?: Pos; // place: the solid block it is set against; use plant: the farmland
  use?: UseKind; // kind "use": pos is the cell that changes (the ground tilled, the crop planted or fed), block the item in hand
  job: string;
  player?: string; // UUID of the player the job is for; a grant only serves its own player
};
export type Refusal = "unsafe" | "player_built" | "protected" | "unknown" | "not_allowed";
export type Verdict = { ok: true } | { ok: false; reason: Refusal; detail: string };
// "old" is ledger ground players had built on before the plugin was installed: nothing there is told apart, so it is off limits
export type Provenance = "own" | "player" | "natural" | "unknown" | "old";
export type ZoneReason = "made" | "reverted" | "asked";

export interface World {
  nameAt: NameAt;
  solidAt?: (p: Pos) => boolean;
  zonesAt?: (p: Pos) => readonly ZoneReason[];
  // the journal's word that the body placed this block and it is still what it placed
  isOwn?: (p: Pos, blockNow: string) => boolean;
  // a grant (or any position test) that lifts provenance, radius and zones at a position
  granted?: (p: Pos, op: Op) => boolean;
  budgetLeft?: (job: string) => boolean;
  occupied?: (p: Pos) => boolean; // a player or mob stands in the cell (not the body itself)
  lightAt?: (p: Pos) => number | null; // 0 to 15, the brighter of sky and block light; null where it is not loaded
  // the plugin's placed-block ledger, when it is on (lib/ledger-state.ts). Present, it is the rule for who built what and
  // the made-name guess is off on fresh ground; absent, every rule is the name guess
  ledger?: (p: Pos) => LedgerCell;
  oldGround?: "strict" | "heuristic"; // with a ledger: strict (default) refuses old ground without a grant, heuristic uses the name guess there
  bodyDug?: (p: Pos, op: Op) => boolean; // an undo putting back a cell the body itself dug: old ground allows that
}

export interface CheckOpts {
  strict?: boolean; // place: the made radius and the kept zones apply, as they do to a dig (what the hands set down, not the stair's fill)
  stand?: Pos; // where the feet are, when the planner knows: geometry is its job, the doors leave it out
  physical?: boolean; // false: only the block itself must be loaded (logs and leaves, which never had the rule)
  clearFalling?: boolean; // a dig that brings a capped, dry column of sand or gravel down beside the body: needs `stand`, and the column's probe
  settling?: boolean; // with clearFalling: clearing what already came down, so the cells the column left empty are not open space
}

const ok: Verdict = { ok: true };
const no = (reason: Refusal, detail: string): Verdict => ({ ok: false, reason, detail });

// words are the planners' own where they have them, so a refusal at a door reads like one at the plan
const WORDS = {
  unknown: "it cannot see far enough ahead",
  liquid: "liquid next to it",
  falling: "sand or gravel overhead",
  stand: "it cannot be reached from there",
  made: "something a player built is too close",
  here: "a player built this",
  zone: "its digs were undone near there",
  noLedger: "it cannot tell who built there",
  old: "this is ground players built on; it needs someone to ask",
};
const AIR = /^(air|cave_air|void_air)$/;

export function provenanceAt(pos: Pos, blockNow: string | null, world: Pick<World, "isOwn" | "zonesAt" | "ledger" | "oldGround">): Provenance {
  if (blockNow === null) return "unknown";
  if (world.isOwn?.(pos, blockNow)) return "own";
  if (!world.ledger) return isMade(blockNow) || world.zonesAt?.(pos).includes("made") ? "player" : "natural";
  const cell = world.ledger(pos);
  if (!cell.known) return "unknown";
  if (cell.owner === "self") return "own";
  if (cell.old && world.oldGround !== "heuristic") return "old";
  // a cell that is air now was cleared since the ledger was read: whoever placed it, nothing stands there
  if (cell.owner === "player" && !AIR.test(blockNow)) return "player";
  if (world.zonesAt?.(pos).includes("made")) return "player";
  return cell.old && isMade(blockNow) ? "player" : "natural";
}

export type MadeScan = "made" | "unknown" | null;

// whether the block at `p` counts as something a player built, for the made radius. With the ledger that is what it
// says (and on old ground the name guess too: the ledger cannot tell the old builds apart); without, the name guess
export function builtAt(p: Pos, name: string, world: Pick<World, "ledger">): MadeScan {
  if (!world.ledger) return isMade(name) ? "made" : null;
  if (AIR.test(name)) return null;
  const cell = world.ledger(p);
  if (!cell.known) return "unknown";
  if (cell.owner === "player") return "made";
  return cell.old && isMade(name) ? "made" : null;
}

// built blocks in the cube around `target`, and over it in its column; `skip` leaves out the ones that don't count.
// "unknown" when none is found but the ledger could not speak for a block in the way
export function madeScan(target: Pos, world: World, skip: (p: Pos) => boolean): MadeScan {
  let blind = false;
  const look = (dx: number, dy: number, dz: number): boolean => {
    const p = { x: target.x + dx, y: target.y + dy, z: target.z + dz };
    const name = world.nameAt(p);
    if (name === null) return false;
    const built = builtAt(p, name, world);
    if (built === null || skip(p)) return false;
    if (built === "made") return true;
    blind = true;
    return false;
  };
  for (let dx = -MADE_RADIUS; dx <= MADE_RADIUS; dx++)
    for (let dy = -MADE_RADIUS; dy <= MADE_RADIUS; dy++) for (let dz = -MADE_RADIUS; dz <= MADE_RADIUS; dz++) if (look(dx, dy, dz)) return "made";
  for (let dy = MADE_RADIUS + 1; dy <= BUILD_HEIGHT; dy++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (look(dx, dy, dz)) return "made";
  return blind ? "unknown" : null;
}

// for the callers that only need a yes: a build too close, or no way to tell
export const madeNear = (target: Pos, world: World, skip: (p: Pos) => boolean): boolean => madeScan(target, world, skip) !== null;

const noMade = (scan: Exclude<MadeScan, null>): Verdict => (scan === "made" ? no("player_built", WORDS.made) : no("unknown", WORDS.noLedger));

function physical(pos: Pos, nameAt: NameAt, stand?: Pos, clearFalling = false, settling = false): Verdict | null {
  const around = SIX.map(([dx, dy, dz]) => nameAt({ x: pos.x + dx, y: pos.y + dy, z: pos.z + dz }));
  const over = [1, 2].map((dy) => nameAt({ x: pos.x, y: pos.y + dy, z: pos.z }));
  if (around.some((n) => n === null) || over.some((n) => n === null)) return no("unknown", WORDS.unknown);
  if (stand && !standOk(pos, stand)) return no("unsafe", WORDS.stand);
  if (around.some((n) => isLiquid(n as string))) return no("unsafe", WORDS.liquid);
  // what stands over the target comes down once it is gone, and what is two over follows
  if (over.some((n) => isFalling(n as string))) {
    if (!clearFalling) return no("unsafe", WORDS.falling);
    // the body is never under the column: it has to say where it stands, and that is beside the cell
    if (!stand) return no("unsafe", WORDS.stand);
    const why = fallingWhy(pos, nameAt, settling);
    if (why) return no("unsafe", why);
  }
  return null;
}

function checkDig(op: Op, world: World, opts: CheckOpts): Verdict {
  const here = world.nameAt(op.pos);
  if (here === null) return no("unknown", WORDS.unknown);
  if (opts.physical !== false) {
    const bad = physical(op.pos, world.nameAt, opts.stand, opts.clearFalling, opts.settling);
    if (bad) return bad;
  }

  const granted = (p: Pos): boolean => world.granted?.(p, op) === true;
  const prov = provenanceAt(op.pos, here, world);
  if (prov === "unknown") return no("unknown", WORDS.noLedger);
  if (prov === "old" && !granted(op.pos)) return no("player_built", WORDS.old);
  if (prov === "player" && !granted(op.pos)) return no("player_built", WORDS.here);

  // the body's own block is exempt at its own position and nowhere else
  const skip = (p: Pos): boolean => granted(p) || (world.isOwn?.(p, world.nameAt(p) ?? "") ?? false);
  const scan = madeScan(op.pos, world, skip);
  if (scan) return noMade(scan);

  const kept = world.zonesAt?.(op.pos).some((z) => z !== "made") ?? false;
  if (kept && !granted(op.pos)) return no("protected", WORDS.zone);
  return ok;
}

// what fill the stair may set down, in the order it uses it: natural blocks first, cobblestone last because it reads
// as a build to anything that has not journalled its own
export const PLACEABLE = ["dirt", "stone", "netherrack", "cobbled_deepslate", "cobblestone"] as const;
// what the hands set down besides: a table, a furnace, a chest, a torch, any bed. Never in the stair's fill order
const FIXTURES = /^(crafting_table|furnace|chest|torch|\w+_bed)$/;
// the one widening for planting: these saplings and no other plant (pale oak, azalea and mangrove propagules are left out)
export const SAPLINGS = ["oak_sapling", "spruce_sapling", "birch_sapling", "jungle_sapling", "acacia_sapling", "dark_oak_sapling", "cherry_sapling"] as const;
export const placeable = (name: string): boolean => (PLACEABLE as readonly string[]).includes(name) || FIXTURES.test(name) || (SAPLINGS as readonly string[]).includes(name);
// what the mind may ask for: the stair's stone is its own fill and not on the list
export const handsPlaceable = (name: string): boolean => name !== "stone" && placeable(name);
export const isSapling = (name: string): boolean => (SAPLINGS as readonly string[]).includes(name);
// what a sapling goes in, and the light it needs to grow
export const SAPLING_GROUND = ["grass_block", "dirt", "podzol", "coarse_dirt", "rooted_dirt"] as const;
export const SAPLING_LIGHT = 9;
const REPLACEABLE = /^(air|cave_air|void_air|short_grass|grass|tall_grass|fern|large_fern|dead_bush|short_dry_grass|tall_dry_grass|leaf_litter|snow)$/;
export const isReplaceable = (name: string): boolean => REPLACEABLE.test(name);

// a sapling goes on the top of grass or dirt, and only where there is light to grow it
function checkSapling(op: Op, world: World): Verdict | null {
  const on = op.against;
  if (!on || on.x !== op.pos.x || on.z !== op.pos.z || on.y !== op.pos.y - 1) return no("not_allowed", "a sapling goes on the ground, not against a side");
  if (!(SAPLING_GROUND as readonly string[]).includes(world.nameAt(on) ?? "")) return no("not_allowed", "a sapling only goes in grass or dirt");
  const light = world.lightAt?.(op.pos);
  if (light === undefined || light === null) return no("unknown", WORDS.unknown);
  if (light < SAPLING_LIGHT) return no("not_allowed", "it is too dark there for a sapling to grow");
  return null;
}

// ---- using an item on a block: the hoe, seeds and bone meal ----

// the ground a hoe turns to farmland (a dirt path is a player's work, so it is not here); what goes in farmland, by item
export const TILLABLE = ["grass_block", "dirt"] as const;
export const CROP_OF: Readonly<Record<string, string>> = {
  wheat_seeds: "wheat",
  beetroot_seeds: "beetroots",
  melon_seeds: "melon_stem",
  pumpkin_seeds: "pumpkin_stem",
  carrot: "carrots",
  potato: "potatoes",
};
export const CROPS: readonly string[] = Object.values(CROP_OF);
export const isHoe = (name: string): boolean => /_hoe$/.test(name);
// a pen or a fenced field is looked for this far from the ground it would till
export const FIELD_REACH = 8;

// A hoe goes on natural grass or dirt a player has not built near or fenced in; seeds go only in farmland the body made
// itself (a player's farm is hands-off, and so are its crops); bone meal only on a crop it planted. Own blocks are the
// journal's word, so these hold across a restart.
function checkUse(op: Op, world: World): Verdict {
  const here = world.nameAt(op.pos);
  const granted = (p: Pos): boolean => world.granted?.(p, op) === true;
  if (here === null || (op.against && world.nameAt(op.against) === null)) return no("unknown", WORDS.unknown);
  const own = (p: Pos): boolean => world.isOwn?.(p, world.nameAt(p) ?? "") ?? false;

  if (op.use === "till") {
    if (!(TILLABLE as readonly string[]).includes(here) || !isHoe(op.block ?? "")) return no("not_allowed", "a hoe only turns grass or dirt to farmland");
    const above = world.nameAt({ x: op.pos.x, y: op.pos.y + 1, z: op.pos.z });
    if (above === null) return no("unknown", WORDS.unknown);
    if (!/^(air|cave_air|void_air)$/.test(above)) return no("not_allowed", "something grows or stands on it");
    if (!granted(op.pos)) {
      if (world.ledger) {
        const prov = provenanceAt(op.pos, here, world);
        if (prov === "unknown") return no("unknown", WORDS.noLedger);
        if (prov === "old") return no("player_built", WORDS.old);
        if (prov === "player") return no("player_built", WORDS.here);
      }
      const scan = madeScan(op.pos, world, (p) => granted(p) || own(p));
      if (scan) return noMade(scan);
      const field = enclosureAt({ x: op.pos.x, y: op.pos.y + 1, z: op.pos.z }, world.nameAt, (p, n) => world.isOwn?.(p, n) ?? false, FIELD_REACH);
      if (field.enclosed) return no("player_built", "it stands in a field or a building a player made");
      if ((world.zonesAt?.(op.pos).length ?? 0) > 0) return no("protected", WORDS.zone);
    }
  } else if (op.use === "plant") {
    if (CROP_OF[op.block ?? ""] === undefined) return no("not_allowed", "it does not plant that");
    if (!op.against || world.nameAt(op.against) !== "farmland") return no("not_allowed", "seeds only go in farmland");
    if (!own(op.against) && !granted(op.against)) return no("player_built", "that farmland is a player's");
    if (!/^(air|cave_air|void_air)$/.test(here)) return no("not_allowed", "something is already growing there");
    if (world.occupied?.(op.pos)) return no("not_allowed", "someone is standing there");
  } else if (op.use === "bonemeal") {
    if (op.block !== "bone_meal" || !CROPS.includes(here)) return no("not_allowed", "bone meal only goes on a crop");
    if (!own(op.pos) && !granted(op.pos)) return no("player_built", "that crop is a player's");
  } else return no("not_allowed", "it does not use that there");

  if (op.use !== "bonemeal" && world.budgetLeft && !world.budgetLeft(op.job)) return no("not_allowed", "it has changed enough blocks for now");
  return ok;
}

// Made radius, liquid and falling are about what breaking takes apart; a block set down can't, and the stair's own
// fill would otherwise refuse against the cobblestone it laid before. The hands (`strict`) set blocks down among
// things players built, which is as bad as digging them, so for them the radius and the kept zones count.
function checkPlace(op: Op, world: World, opts: CheckOpts): Verdict {
  const here = world.nameAt(op.pos);
  if (here === null || (op.against && world.nameAt(op.against) === null)) return no("unknown", WORDS.unknown);
  const prov = provenanceAt(op.pos, here, world);
  if (prov === "unknown") return no("unknown", WORDS.noLedger);
  if (prov === "old" && world.granted?.(op.pos, op) !== true && !world.bodyDug?.(op.pos, op)) return no("player_built", WORDS.old);
  if (prov === "player" && world.granted?.(op.pos, op) !== true) return no("player_built", WORDS.here);

  if (!op.block || !placeable(op.block) || (opts.strict && !handsPlaceable(op.block))) return no("not_allowed", "it does not set that block down");
  if (!REPLACEABLE.test(here)) return no("not_allowed", "something is already there");
  if (!op.against || !world.solidAt?.(op.against)) return no("not_allowed", "nothing solid to set it against");
  if (world.occupied?.(op.pos)) return no("not_allowed", "someone is standing there");
  const planting = isSapling(op.block) ? checkSapling(op, world) : null;
  if (planting) return planting;
  if (opts.strict) {
    const skip = (p: Pos): boolean => world.granted?.(p, op) === true || (world.isOwn?.(p, world.nameAt(p) ?? "") ?? false);
    const scan = madeScan(op.pos, world, skip);
    if (scan) return noMade(scan);
    if ((world.zonesAt?.(op.pos).length ?? 0) > 0 && world.granted?.(op.pos, op) !== true) return no("protected", WORDS.zone);
  }
  if (world.budgetLeft && !world.budgetLeft(op.job)) return no("not_allowed", "it has set down enough blocks for now");
  return ok;
}

export function check(op: Op, world: World, opts: CheckOpts = {}): Verdict {
  return op.kind === "dig" ? checkDig(op, world, opts) : op.kind === "use" ? checkUse(op, world) : checkPlace(op, world, opts);
}

// ---- grants: a player asks for help with something, for a while, in a box ----

export type Box = { min: Pos; max: Pos };
export type Grant = { player: string; box: Box; expires: number; ops: readonly Kind[] };
export const MAX_GRANTS = 3;
export const MAX_GRANT_SPAN = 16;

const span = (box: Box): number => Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) + 1;
const inBox = (p: Pos, b: Box): boolean =>
  p.x >= b.min.x && p.x <= b.max.x && p.y >= b.min.y && p.y <= b.max.y && p.z >= b.min.z && p.z <= b.max.z;

// in memory only: a restart ends every grant
export class GrantStore {
  private grants: Grant[] = [];

  live(now: number): readonly Grant[] {
    this.grants = this.grants.filter((g) => g.expires > now);
    return this.grants;
  }

  // false when three are live already or the box is too wide
  add(grant: Grant, now: number): boolean {
    if (span(grant.box) > MAX_GRANT_SPAN || grant.expires <= now) return false;
    if (this.live(now).length >= MAX_GRANTS) return false;
    this.grants.push(grant);
    return true;
  }

  covers(p: Pos, op: Op, now: number): boolean {
    if (!op.player) return false;
    return this.live(now).some((g) => g.player === op.player && g.ops.includes(op.kind) && inBox(p, g.box));
  }

  clear(): void {
    this.grants = [];
  }
}

// ---- how many blocks it may set down ----

export const PLACE_JOB_MAX = 16;
export const PLACE_DAY_MAX = 256;
const DAY_MS = 24 * 60 * 60_000;

export class PlaceBudget {
  private perJob = new Map<string, number>();
  private day: number[] = [];
  constructor(
    private readonly jobMax = PLACE_JOB_MAX,
    private readonly dayMax = PLACE_DAY_MAX
  ) {}

  left(job: string, now: number): boolean {
    this.day = this.day.filter((t) => now - t < DAY_MS);
    return (this.perJob.get(job) ?? 0) < this.jobMax && this.day.length < this.dayMax;
  }

  spend(job: string, now: number): void {
    this.perJob.set(job, (this.perJob.get(job) ?? 0) + 1);
    this.day.push(now);
  }
}

// ---- reading the world cheaply ----

// Names, remembered for one task's scans: neighbouring made-radius cubes overlap heavily (a canopy asks about
// hundreds of leaves) and nothing here needs a block to be read twice. Unloaded cells are never remembered.
export function memoNames(nameAt: NameAt): NameAt {
  const seen = new Map<number, string>();
  const key = (p: Pos): number | null =>
    Math.abs(p.x) < 1 << 20 && Math.abs(p.z) < 1 << 20 && p.y >= -64 && p.y < 448 ? ((p.x + (1 << 20)) * 2 ** 21 + (p.z + (1 << 20))) * 512 + (p.y + 64) : null;
  return (p) => {
    const k = key(p);
    if (k === null) return nameAt(p);
    const hit = seen.get(k);
    if (hit !== undefined) return hit;
    const name = nameAt(p);
    if (name !== null) seen.set(k, name);
    return name;
  };
}
