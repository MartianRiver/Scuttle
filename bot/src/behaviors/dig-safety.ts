// The look-before-you-dig rule every mining step shares. The rules themselves are lib/policy.ts, the same
// check the doors run again at the moment of the dig; this is the planners' view of it (a stand, a name grid).
// A block is dug only when digging it can't let lava or water loose, bring sand or gravel down on the body,
// or take apart something a player made.
import { journal } from "../lib/journal";
import { ledgerWorld } from "../lib/ledger-state";
import { builtAt, check, type Op } from "../lib/policy";
import { BUILD_HEIGHT, MADE_RADIUS, isKit, isMade, type NameAt, type Pos } from "../lib/block-rules";

export * from "../lib/block-rules";

// A position test lifts the made-block rules for the blocks a player pointed at: a grant, as far as a planner
// can see. There is no "all of it" form. It never touches liquid, falling or standing checks.
export type DigOpts = { allowMade?: (p: Pos) => boolean; clearFalling?: boolean };

// the made blocks that make safeToDig refuse a target: within the radius, or above it in its column; the body's own
// (the journal's word) are not builds. With the ledger on they are the blocks it says a player placed; a block it cannot
// speak for is not listed here (the gate refuses it as unknown)
export function madeBlocksNear(target: Pos, nameAt: NameAt): Pos[] {
  const found: Pos[] = [];
  const ledger = ledgerWorld();
  const look = (dx: number, dy: number, dz: number) => {
    const p = { x: target.x + dx, y: target.y + dy, z: target.z + dz };
    const name = nameAt(p);
    if (name !== null && builtAt(p, name, ledger) === "made" && !journal.ownAt(p, name)) found.push(p);
  };
  for (let dx = -MADE_RADIUS; dx <= MADE_RADIUS; dx++)
    for (let dy = -MADE_RADIUS; dy <= MADE_RADIUS; dy++) for (let dz = -MADE_RADIUS; dz <= MADE_RADIUS; dz++) look(dx, dy, dz);
  for (let dy = MADE_RADIUS + 1; dy <= BUILD_HEIGHT; dy++)
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) look(dx, dy, dz);
  return found;
}

// a made block in a cell a plan means to dig. A player's is refused. The body's own kit is left alone, and the words say
// so and what to do, since digging it would drop the chest's items or lose the table. Anything else of its own (a torch,
// scaffolding) is dug like the rock around it, as the policy lets it.
export function madeInWay(p: Pos, name: string): { kind: "refused" | "blocked"; detail: string } | null {
  if (!journal.ownAt(p, name) && !journal.restoredAt(p, name)) {
    const built = builtAt(p, name, ledgerWorld());
    if (built === "made") return { kind: "refused", detail: "something a player built is in the way" };
    return built === "unknown" ? { kind: "blocked", detail: "it cannot tell who built there" } : null;
  }
  if (!isMade(name) || !isKit(name)) return null;
  return { kind: "blocked", detail: `its own ${name.replace(/_/g, " ")} is in the way, pick it up first or go another way` };
}

function digVerdict(target: Pos, nameAt: NameAt, stand?: Pos, opts: DigOpts = {}) {
  const op: Op = { kind: "dig", pos: target, job: "plan" };
  return check(op, { nameAt, isOwn: (p, n) => journal.ownAt(p, n) || journal.restoredAt(p, n), ...ledgerWorld(), granted: opts.allowMade && ((p) => opts.allowMade?.(p) === true) }, { stand, clearFalling: opts.clearFalling });
}

export function safeToDig(target: Pos, nameAt: NameAt, stand?: Pos, opts: DigOpts = {}): boolean {
  return digVerdict(target, nameAt, stand, opts).ok;
}

// what to tell when safeToDig said no and no made block explains it: the policy's own words (old ground, no ledger
// answer, liquid), not a guess that it could not see
export function turnedDown(target: Pos, nameAt: NameAt, stand?: Pos, opts: DigOpts = {}): { kind: "refused" | "blocked"; detail: string } {
  const v = digVerdict(target, nameAt, stand, opts);
  if (v.ok) return { kind: "blocked", detail: "it cannot see far enough ahead" };
  return { kind: v.reason === "player_built" ? "refused" : "blocked", detail: v.detail };
}
