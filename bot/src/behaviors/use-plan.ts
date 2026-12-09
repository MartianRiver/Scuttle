// What using an item on a block means, planned apart from the world: the closed list of (item, block) pairs the body
// right-clicks, and which cell each one changes. The policy (lib/policy.ts checkUse) judges whether it may, at the moment
// of the use; this only says what the use is. Pure and tested.
import type { Pos } from "../lib/block-rules";
import { CROP_OF, CROPS, isHoe, TILLABLE, type UseKind } from "../lib/policy";

export type BlockUse = { kind: UseKind; click: Pos; at: Pos; clear?: Pos };
export type UseNo = { reason: "not_allowed" | "no_room"; detail: string };

// small plants a hoe cannot go through, which the body takes off the ground first (a dig the gate asks about)
const SOFT = /^(short_grass|grass|fern|dead_bush|short_dry_grass|leaf_litter)$/;
const AIR = /^(air|cave_air|void_air)$/;

const up = (p: Pos, dy = 1): Pos => ({ x: p.x, y: p.y + dy, z: p.z });

// `click` is the block the right-click lands on, `at` the cell it changes.
// `target` is the block pointed at: the ground for a hoe or seeds, the crop for bone meal; `nameAt` reads the world
export function planBlockUse(item: string, target: { pos: Pos; name: string }, nameAt: (p: Pos) => string | null): { ok: true; use: BlockUse } | ({ ok: false } & UseNo) {
  const no = (reason: UseNo["reason"], detail: string) => ({ ok: false as const, reason, detail });
  if (isHoe(item)) {
    if (!(TILLABLE as readonly string[]).includes(target.name)) return no("not_allowed", "a hoe only turns grass or dirt to farmland");
    const over = nameAt(up(target.pos));
    if (over === null) return no("no_room", "it cannot see what is over that ground");
    if (AIR.test(over)) return { ok: true, use: { kind: "till", click: target.pos, at: target.pos } };
    if (SOFT.test(over)) return { ok: true, use: { kind: "till", click: target.pos, at: target.pos, clear: up(target.pos) } };
    return no("no_room", "something stands or grows on that ground");
  }
  if (CROP_OF[item] !== undefined) {
    if (target.name !== "farmland") return no("not_allowed", "seeds only go in farmland");
    const over = nameAt(up(target.pos));
    if (over === null) return no("no_room", "it cannot see what is over that farmland");
    if (!AIR.test(over)) return no("no_room", "something is already there");
    return { ok: true, use: { kind: "plant", click: target.pos, at: up(target.pos) } };
  }
  if (item === "bone_meal") {
    if (!CROPS.includes(target.name)) return no("not_allowed", "bone meal only goes on a crop it planted");
    return { ok: true, use: { kind: "bonemeal", click: target.pos, at: target.pos } };
  }
  return no("not_allowed", "it uses a hoe on grass or dirt, seeds in farmland and bone meal on its crop");
}

// where `ahead` and `here` point: the cell in front of the feet or under them, and the ground that goes with it. A crop
// standing in front is the target itself (bone meal), anything else the block under that cell
export function aimAt(where: "ahead" | "here", feet: Pos, facing: { dx: number; dz: number }, nameAt: (p: Pos) => string | null): { pos: Pos; name: string } | null {
  const front = where === "ahead" ? { x: feet.x + facing.dx, y: feet.y, z: feet.z + facing.dz } : feet;
  const crop = where === "ahead" ? nameAt(front) : null;
  if (crop && CROPS.includes(crop)) return { pos: front, name: crop };
  const ground = up(front, -1);
  const name = nameAt(ground);
  return name === null ? null : { pos: ground, name };
}
