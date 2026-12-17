// Where a table goes in a 1-wide stair: a niche cut in plain rock beside the body, or the words for why there is none.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isFalling } from "../src/lib/block-rules";
import { planNiche } from "../src/behaviors/niche-plan";

type P = { x: number; y: number; z: number };
const key = (p: P) => `${p.x},${p.y},${p.z}`;

// rock everywhere except the cells given; the body stands at 0,0,0 in a stair going along x (open ahead and one step up behind)
function world(over: Record<string, string> = {}) {
  const cells: Record<string, string> = {
    "0,0,0": "air", "0,1,0": "air",
    "1,0,0": "air", "1,1,0": "air", "1,-1,0": "air", // the step down ahead
    "-1,1,0": "air", "-1,2,0": "air", // the step up behind
    ...over,
  };
  const nameAt = (p: P) => cells[key(p)] ?? "stone";
  const solid = (p: P) => !/^(air|cave_air|water|lava)$/.test(nameAt(p)) && !/^(torch|vine)$/.test(nameAt(p));
  return { nameAt, solid };
}
const feet = { x: 0, y: 0, z: 0 };
const fine = () => null;

test("the first side wall of plain rock with rock all round it is cut", () => {
  const w = world();
  const r = planNiche(feet, w.nameAt, w.solid, fine);
  assert.deepEqual(r, { ok: true, cell: { x: 0, y: 0, z: 1 } });
});

test("the cells of the way up and down are never the niche", () => {
  // ahead is air, behind has air above it: neither is plain rock beside the body that has rock round it
  const w = world({ "0,0,1": "oak_planks", "0,0,-1": "oak_planks" });
  const r = planNiche(feet, w.nameAt, w.solid, fine);
  assert.equal(r.ok, false);
});

test("a cell that would open into a cave, water or loose ground is passed over", () => {
  const cave = world({ "0,0,2": "air" });
  assert.deepEqual(planNiche(feet, cave.nameAt, cave.solid, fine), { ok: true, cell: { x: 0, y: 0, z: -1 } });
  const wet = world({ "0,1,1": "water", "0,0,-1": "oak_planks" });
  const r = planNiche(feet, wet.nameAt, wet.solid, fine);
  assert.equal(r.ok, false);
  const sand = world({ "0,0,1": "stone", "0,1,1": "gravel", "0,0,-1": "oak_planks" });
  assert.equal(isFalling("gravel"), true);
  assert.equal(planNiche(feet, sand.nameAt, sand.solid, fine).ok, false);
  // the floor under the niche has to be there for the table to stand on
  const hole = world({ "0,-1,1": "air", "0,-1,-1": "air" });
  assert.equal(planNiche(feet, hole.nameAt, hole.solid, fine).ok, false);
});

test("only plain rock: not a made block, an ore or a chest", () => {
  const w = world({ "0,0,1": "iron_ore", "0,0,-1": "cobblestone" });
  const r = planNiche(feet, w.nameAt, w.solid, fine);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.detail, /not plain rock/);
  const dirt = world({ "0,0,1": "dirt", "0,0,-1": "oak_planks" });
  assert.equal(planNiche(feet, dirt.nameAt, dirt.solid, fine).ok, true);
});

test("the gate's word on a cell skips it and is told when it was the reason", () => {
  const w = world();
  const r = planNiche(feet, w.nameAt, w.solid, (c) => (c.z === 1 ? "something a player built is too close" : null));
  assert.deepEqual(r, { ok: true, cell: { x: 0, y: 0, z: -1 } });
  const all = planNiche(feet, w.nameAt, w.solid, () => "something a player built is too close");
  assert.equal(all.ok, false);
  if (!all.ok) assert.match(all.detail, /player built/);
});

test("a cell it cannot see is not cut", () => {
  const w = world();
  const r = planNiche(feet, (p) => (p.z === 1 || p.z === -1 ? null : w.nameAt(p)), w.solid, fine);
  assert.equal(r.ok, false);
});
