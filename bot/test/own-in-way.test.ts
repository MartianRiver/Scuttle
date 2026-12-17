// A made block in the cell a tunnel or a stair means to dig: a player's is refused, the body's own kit stops it in
// words, and its other things (a torch, scaffolding) are dug as the rock around them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { planStep, type Facing, type Grid } from "../src/behaviors/dig-down-plan";
import { madeInWay } from "../src/behaviors/dig-safety";
import { planTunnelStep, type Rules } from "../src/behaviors/tunnel-plan";
import { journal } from "../src/lib/journal";

// far from every other test, since the journal is one shared instance
const OX = 7000;
const east: Facing = { dx: 1, dz: 0 };
const rules: Rules = { canBreak: (n) => n !== "bedrock", missingTool: () => null };
const through = { through: true };
const NOT_SOLID = ["air", "wall_torch", "torch"];

// rock from x 1 on (relative), floor at y 64, the body at (OX, 65, 0) in the open
function rock(extra: Record<string, string> = {}): Grid {
  const name = (p: { x: number; y: number; z: number }): string => {
    const hit = extra[`${p.x - OX},${p.y},${p.z}`];
    if (hit) return hit;
    if (p.y <= 64) return "stone";
    if (p.y >= 65 && p.y <= 68 && p.x - OX >= 1) return "stone";
    return "air";
  };
  return { name, solid: (p) => !NOT_SOLID.includes(name(p)) };
}
const cur = { x: OX, y: 65, z: 0 };
const cell = (dx: number, y: number) => ({ x: OX + dx, y, z: 0 });
const own = (dx: number, y: number, after: string, ownIt = true) =>
  journal.add({ t: 1, op: "place", pos: cell(dx, y), before: "air", after, job: "t", own: ownIt });

test("a made block nobody placed is still refused as a player's, in the tunnel and the stair", () => {
  const g = rock({ "1,66,0": "chest" });
  assert.deepEqual(planTunnelStep(g, cur, east, rules), { kind: "refused", detail: "something a player built is in the way" });
  assert.deepEqual(planStep(g, cur, east, rules.canBreak, through), { kind: "refused", detail: "something a player built is in the way" });
  // under it the next cell is too close to dig
  assert.equal(planTunnelStep(rock({ "1,65,0": "chest" }), cur, east, rules).kind, "refused");
});

test("its own chest, table or furnace in the line of a tunnel stops it, in words, and is never dug", () => {
  own(1, 65, "chest");
  own(1, 66, "crafting_table");
  const feet = planTunnelStep(rock({ "1,65,0": "chest" }), cur, east, rules);
  assert.deepEqual(feet, { kind: "blocked", detail: "its own chest is in the way, pick it up first or go another way" });
  const head = planTunnelStep(rock({ "1,66,0": "crafting_table" }), cur, east, rules);
  assert.deepEqual(head, { kind: "blocked", detail: "its own crafting table is in the way, pick it up first or go another way" });
  own(2, 65, "furnace");
  assert.equal(madeInWay(cell(2, 65), "furnace")?.kind, "blocked");
});

test("the stair stops on its own kit too", () => {
  own(1, 65, "furnace");
  const plan = planStep(rock({ "1,65,0": "furnace" }), cur, east, rules.canBreak, through);
  assert.deepEqual(plan, { kind: "blocked", detail: "its own furnace is in the way, pick it up first or go another way" });
});

test("its own torch or scaffolding is not a build: the torch is walked through, the cobblestone dug", () => {
  own(1, 65, "wall_torch");
  own(1, 66, "cobblestone");
  const g = rock({ "1,65,0": "wall_torch", "1,66,0": "cobblestone" });
  const p = planTunnelStep(g, cur, east, rules);
  assert.equal(p.kind, "step");
  if (p.kind === "step") assert.deepEqual(p.dig, [cell(1, 66)]);
  // a torch nobody placed (a mineshaft's) stays a build
  assert.equal(madeInWay(cell(20, 65), "wall_torch")?.kind, "refused");
});

test("a journal entry for a block that has since changed does not make it its own", () => {
  own(1, 66, "chest");
  assert.deepEqual(planTunnelStep(rock({ "1,66,0": "barrel" }), cur, east, rules), { kind: "refused", detail: "something a player built is in the way" });
});
