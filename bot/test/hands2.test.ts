import assert from "node:assert/strict";
import { test } from "node:test";
import { createDispatcher } from "../src/api/dispatch";
import { EventLog } from "../src/api/events";
import { parseFrame } from "../src/api/protocol";
import { feedRefusal, huntRefusal, huntWeapon, isFarmDrop, ownerRefusal, readMob, type MobRead } from "../src/behaviors/mob-plan";
import { bestWeapon } from "../src/behaviors/stance";
import { aimAt, planBlockUse } from "../src/behaviors/use-plan";
import { enclosureAt } from "../src/lib/enclosure";
import { Journal, parseLines } from "../src/lib/journal";
import { check, type Op, type Pos, type World } from "../src/lib/policy";
import type { NameAt } from "../src/lib/block-rules";

const key = (p: Pos) => `${p.x},${p.y},${p.z}`;
const P = (x: number, y: number, z: number): Pos => ({ x, y, z });
// ground at y 69 is grass, everything above is air, stone below 69
function field(put: Array<[Pos, string]> = []): NameAt {
  const m = new Map(put.map(([p, n]) => [key(p), n]));
  return (p) => m.get(key(p)) ?? (p.y > 69 ? "air" : p.y === 69 ? "grass_block" : "stone");
}
const G = P(10, 69, 10); // the ground cell
const till = (block = "wooden_hoe"): Op => ({ kind: "use", use: "till", pos: G, against: G, block, job: "use@1" });
const verdict = (v: ReturnType<typeof check>) => (v.ok ? "ok" : v.reason);

// ---- the hoe ----

test("till: natural grass or dirt passes, anything else, a roof, a build near or a pen does not", () => {
  assert.equal(verdict(check(till(), { nameAt: field() })), "ok");
  assert.equal(verdict(check(till("stone_hoe"), { nameAt: field([[G, "dirt"]]) })), "ok");
  assert.equal(verdict(check(till("stick"), { nameAt: field() })), "not_allowed", "only a hoe");
  assert.equal(verdict(check(till(), { nameAt: field([[G, "sand"]]) })), "not_allowed");
  assert.equal(verdict(check(till(), { nameAt: field([[G, "dirt_path"]]) })), "not_allowed", "a dirt path is a player's work");
  assert.equal(verdict(check(till(), { nameAt: field([[P(10, 70, 10), "short_grass"]]) })), "not_allowed", "the plan clears small grass first");
  assert.equal(verdict(check(till(), { nameAt: field([[P(12, 70, 10), "oak_planks"]]) })), "player_built", "a made block within three");
  assert.equal(verdict(check(till(), { nameAt: field([[P(10, 75, 10), "oak_planks"]]) })), "player_built", "under a build");
  assert.equal(verdict(check(till(), { nameAt: field(), zonesAt: () => ["reverted"] })), "protected");
  assert.equal(verdict(check(till(), { nameAt: field(), granted: () => true })), "ok", "a grant from the player it is for lifts it");
});

test("till: a fenced pen refuses from its middle, a body-built fence does not count", () => {
  const ring = (cx: number, cz: number, r: number, name = "oak_fence"): Array<[Pos, string]> => {
    const out: Array<[Pos, string]> = [];
    for (let i = -r; i <= r; i++) for (const [x, z] of [[cx + i, cz - r], [cx + i, cz + r], [cx - r, cz + i], [cx + r, cz + i]]) out.push([P(x, 70, z), name]);
    return out;
  };
  const wide = ring(10, 10, 7); // fence 7 away on every side: past the radius of three, inside the field reach
  assert.equal(verdict(check(till(), { nameAt: field(wide) })), "player_built");
  assert.equal(verdict(check(till(), { nameAt: field(wide), isOwn: (_p, n) => n === "oak_fence" })), "ok", "its own fence is not someone's pen");
  assert.equal(verdict(check(till(), { nameAt: field(ring(10, 10, 12)) })), "ok", "past the field reach it cannot see the fence (the limit, said in the report)");
  assert.equal(verdict(check(till(), { nameAt: field([[P(16, 70, 10), "oak_fence"]]) })), "ok", "one fence line is not a pen");
});

// ---- seeds and bone meal: only on what the journal says it made ----

const plant = (against: Pos, block = "wheat_seeds"): Op => ({ kind: "use", use: "plant", pos: P(against.x, against.y + 1, against.z), against, block, job: "use@2" });
const farm = (extra: Array<[Pos, string]> = []) => field([[G, "farmland"], ...extra]);

test("plant: seeds only in farmland it made itself; a player's farm and crops are hands-off", () => {
  const mine = (p: Pos, n: string) => key(p) === key(G) && n === "farmland";
  assert.equal(verdict(check(plant(G), { nameAt: farm(), isOwn: mine })), "ok");
  assert.equal(verdict(check(plant(G, "carrot"), { nameAt: farm(), isOwn: mine })), "ok");
  assert.equal(verdict(check(plant(G), { nameAt: farm() })), "player_built", "farmland with no journal entry is a player's");
  assert.equal(verdict(check(plant(G, "diamond"), { nameAt: farm(), isOwn: mine })), "not_allowed");
  assert.equal(verdict(check(plant(G, "oak_sapling"), { nameAt: farm(), isOwn: mine })), "not_allowed", "saplings go through place");
  assert.equal(verdict(check(plant(G), { nameAt: field(), isOwn: mine })), "not_allowed", "not on grass");
  assert.equal(verdict(check(plant(G), { nameAt: farm([[P(10, 70, 10), "wheat"]]), isOwn: mine })), "not_allowed", "already growing");
});

test("bone meal: only on a crop it planted", () => {
  const crop: Op = { kind: "use", use: "bonemeal", pos: P(10, 70, 10), against: P(10, 70, 10), block: "bone_meal", job: "use@3" };
  const w = farm([[P(10, 70, 10), "wheat"]]);
  assert.equal(verdict(check(crop, { nameAt: w, isOwn: () => true })), "ok");
  assert.equal(verdict(check(crop, { nameAt: w })), "player_built", "a player's wheat");
  assert.equal(verdict(check(crop, { nameAt: field([[P(10, 70, 10), "oak_sapling"]]), isOwn: () => true })), "not_allowed", "never a sapling or grass");
  assert.equal(verdict(check({ ...crop, block: "wheat_seeds" }, { nameAt: w, isOwn: () => true })), "not_allowed");
});

test("tilling and planting spend the day's placing budget; bone meal does not need it", () => {
  const w: World = { nameAt: field(), budgetLeft: () => false };
  assert.equal(verdict(check(till(), w)), "not_allowed");
  assert.equal(verdict(check(plant(G), { nameAt: farm(), isOwn: () => true, budgetLeft: () => false })), "not_allowed");
});

// ---- the journal makes it own, and keeps it own across a restart ----

test("a tilled block and a planted crop are journalled as the body's own, and reload as its own", () => {
  const lines = [
    { t: 1, op: "place", pos: G, before: "grass_block", after: "farmland", job: "use@1", own: true },
    { t: 2, op: "place", pos: P(10, 70, 10), before: "air", after: "wheat", job: "use@2", own: true },
  ];
  const j = new Journal();
  j.load(parseLines(lines.map((l) => JSON.stringify(l)).join("\n")));
  assert.ok(j.ownAt(G, "farmland") && j.ownAt(P(10, 70, 10), "wheat"));
  assert.ok(!j.ownAt(G, "dirt"), "farmland that dried back to dirt is natural dirt again");
  assert.ok(!j.ownAt(P(11, 69, 10), "farmland"), "a neighbour with no entry is a player's");
  const own = (p: Pos, n: string) => j.ownAt(p, n);

  // the dig gate lets the body break its own farmland and crop, and its own farmland does not count as a build near it
  const dig = (p: Pos): Op => ({ kind: "dig", pos: p, job: "d" });
  const world = (put: Array<[Pos, string]>): World => ({ nameAt: field(put), isOwn: own });
  const mine = world([[G, "farmland"], [P(10, 70, 10), "wheat"]]);
  assert.equal(verdict(check(dig(G), mine, { physical: false })), "ok");
  assert.equal(verdict(check(dig(P(10, 70, 10)), mine, { physical: false })), "ok");
  assert.equal(verdict(check(dig(P(10, 68, 10)), mine, { physical: false })), "ok", "digging beside its own farm");
  // a player's farmland with no entry stays hands-off, itself and around it
  const theirs: World = { nameAt: field([[G, "farmland"]]), isOwn: own };
  assert.equal(verdict(check(dig(P(11, 69, 10)), world([[P(11, 69, 10), "farmland"]]), { physical: false })), "player_built");
  assert.equal(verdict(check(dig(P(12, 68, 10)), theirs, { physical: false })), "ok", "own farmland is skipped by the made radius");
  assert.equal(verdict(check(dig(P(12, 68, 10)), { nameAt: field([[P(11, 69, 10), "farmland"]]), isOwn: own }, { physical: false })), "player_built");
});

// ---- the enclosure ----

const MADE_AT = (cells: Array<[Pos, string]>) => field(cells);
test("a cell is penned by made blocks on two sides, a roof counts as one, made ground is enough", () => {
  const cell = P(0, 70, 0);
  const open = enclosureAt(cell, MADE_AT([]), () => false, 4);
  assert.deepEqual([open.sides, open.enclosed], [0, false]);
  assert.equal(enclosureAt(cell, MADE_AT([[P(2, 70, 0), "oak_fence"]]), () => false, 4).enclosed, false, "one fence is one side");
  assert.equal(enclosureAt(cell, MADE_AT([[P(2, 70, 0), "oak_fence"], [P(0, 70, -3), "oak_fence_gate"]]), () => false, 4).enclosed, true);
  assert.equal(enclosureAt(cell, MADE_AT([[P(1, 70, 0), "oak_fence"], [P(3, 70, 0), "oak_fence"]]), () => false, 4).sides, 1, "two on one side are one side");
  assert.equal(enclosureAt(cell, MADE_AT([[P(2, 71, 0), "cobblestone_wall"], [P(0, 73, 0), "oak_planks"]]), () => false, 4).enclosed, true, "a wall at head height and a roof");
  assert.equal(enclosureAt(cell, MADE_AT([[P(0, 69, 0), "oak_planks"]]), () => false, 4).enclosed, true, "on a plank floor");
  assert.equal(enclosureAt(cell, MADE_AT([[P(5, 70, 0), "oak_fence"], [P(0, 70, 5), "oak_fence"]]), () => false, 4).enclosed, false, "past the reach");
  assert.equal(enclosureAt(cell, MADE_AT([[P(2, 70, 0), "oak_fence"], [P(0, 70, 2), "oak_fence"]]), (_p, n) => n === "oak_fence", 4).enclosed, false, "its own fence does not count");
  assert.equal(enclosureAt(cell, () => null, () => false, 4).enclosed, false, "unloaded reads as open");
});

// ---- the animal rule ----

const KEYS = ["shared_flags", "custom_name", "baby", "flags", "owneruuid"];
const meta = (v: Record<string, unknown>) => KEYS.map((k) => v[k]);
const mob = (v: Record<string, unknown> = {}, leashed = false): MobRead | null => readMob(meta(v), KEYS, leashed);

test("readMob: a name tag, a baby, a tamed one and a lead are read by key name; unreadable is null", () => {
  assert.deepEqual(mob(), { named: false, baby: false, tamed: false, leashed: false });
  assert.equal(mob({ custom_name: null })?.named, false);
  assert.equal(mob({ custom_name: { text: "Bessie" } })?.named, true);
  assert.equal(mob({ custom_name: "Bessie" })?.named, true);
  assert.equal(mob({ baby: true })?.baby, true);
  assert.equal(mob({ flags: 4 })?.tamed, true);
  assert.equal(mob({ owneruuid: "abc" })?.tamed, true);
  assert.equal(mob({}, true)?.leashed, true);
  assert.equal(readMob([], ["baby"], false), null);
  assert.equal(readMob(undefined, undefined, false), null);
});

test("hunt: farm animals only, and never a calf, a named, led, tamed or penned one", () => {
  const free = mob();
  for (const n of ["cow", "pig", "sheep", "chicken", "rabbit", "mooshroom"]) assert.equal(huntRefusal(n, free, false), null);
  assert.equal(huntRefusal("wolf", free, false)?.reason, "not_allowed");
  assert.equal(huntRefusal("villager", free, false)?.reason, "not_allowed");
  assert.equal(huntRefusal("horse", free, false)?.reason, "not_allowed");
  assert.equal(huntRefusal("cow", mob({ baby: true }), false)?.reason, "refused");
  assert.match(huntRefusal("cow", mob({ custom_name: "Bessie" }), false)?.detail ?? "", /name tag/);
  assert.match(huntRefusal("cow", mob({}, true), false)?.detail ?? "", /lead/);
  assert.match(huntRefusal("cow", mob({ flags: 4 }), false)?.detail ?? "", /tamed/);
  assert.match(huntRefusal("cow", free, true)?.detail ?? "", /pen/);
  assert.equal(huntRefusal("cow", null, false)?.reason, "stuck", "unreadable is not guessed at");
});

test("feed and shear: the same ownership rule, a young animal may be fed", () => {
  assert.equal(feedRefusal("cow", "wheat", mob(), false), null);
  assert.equal(feedRefusal("pig", "carrot", mob(), false), null);
  assert.equal(feedRefusal("cow", "wheat", mob({ baby: true }), false), null);
  assert.equal(feedRefusal("cow", "carrot", mob(), false)?.reason, "not_allowed");
  assert.equal(feedRefusal("wolf", "bone", mob(), false)?.reason, "not_allowed");
  assert.equal(feedRefusal("cow", "wheat", mob({ custom_name: "x" }), false)?.reason, "refused");
  assert.equal(feedRefusal("cow", "wheat", mob(), true)?.reason, "refused");
  assert.equal(ownerRefusal(mob(), false), null);
  assert.equal(ownerRefusal(mob({}, true), false)?.reason, "refused");
});

test("hunt picks up what farm animals drop and nothing else", () => {
  for (const n of ["beef", "porkchop", "mutton", "chicken", "rabbit", "leather", "feather", "rabbit_hide", "white_wool", "light_blue_wool", "cooked_beef"]) assert.ok(isFarmDrop(n), n);
  for (const n of ["diamond", "oak_log", "stone_sword", "bread", "bone", "egg", "wool", "white_wool_carpet", "cobblestone"]) assert.ok(!isFarmDrop(n), n);
});

test("hunt leaves the sword in the pack when anything else living stands beside the animal", () => {
  const pack = ["iron_sword", "stone_axe", "dirt"];
  assert.equal(huntWeapon(pack, false, bestWeapon), "iron_sword");
  assert.equal(huntWeapon(pack, true, bestWeapon), "stone_axe", "an axe does not sweep");
  assert.equal(huntWeapon(["iron_sword"], true, bestWeapon), null, "bare hands rather than a sweep, never a wait");
  assert.equal(huntWeapon([], false, bestWeapon), null);
});

// ---- what a use is ----

test("planBlockUse: the closed list of item and block, and what clears first", () => {
  const nameAt = field([[P(10, 70, 11), "short_grass"], [P(10, 70, 12), "oak_planks"], [P(10, 69, 13), "farmland"], [P(10, 70, 14), "wheat"], [P(10, 69, 14), "farmland"]]);
  const at = (z: number, y = 69) => ({ pos: P(10, y, z), name: nameAt(P(10, y, z)) ?? "air" });
  const till1 = planBlockUse("iron_hoe", at(10), nameAt);
  assert.ok(till1.ok && till1.use.kind === "till" && !till1.use.clear);
  const soft = planBlockUse("wooden_hoe", at(11), nameAt);
  assert.ok(soft.ok && soft.use.clear?.y === 70, "small grass over it comes off first");
  assert.equal(planBlockUse("wooden_hoe", at(12), nameAt).ok, false, "something stands on it");
  assert.equal(planBlockUse("wooden_hoe", { pos: P(10, 68, 10), name: "stone" }, nameAt).ok, false);
  const seed = planBlockUse("wheat_seeds", at(13), nameAt);
  assert.ok(seed.ok && seed.use.kind === "plant" && seed.use.at.y === 70);
  assert.equal(planBlockUse("wheat_seeds", at(10), nameAt).ok, false, "seeds on grass");
  assert.equal(planBlockUse("wheat_seeds", at(14), nameAt).ok, false, "already planted");
  const bone = planBlockUse("bone_meal", at(14, 70), nameAt);
  assert.ok(bone.ok && bone.use.kind === "bonemeal");
  for (const item of ["lava_bucket", "water_bucket", "flint_and_steel", "tnt", "cow_spawn_egg", "oak_boat", "diamond", "stick"]) {
    const r = planBlockUse(item, at(10), nameAt);
    assert.ok(!r.ok && r.reason === "not_allowed", item);
  }
});

test("aimAt: ahead is the ground in front of the feet, a crop in front is itself, here is under the feet", () => {
  const nameAt = field([[P(11, 70, 10), "wheat"]]);
  assert.deepEqual(aimAt("ahead", P(10, 70, 10), { dx: 0, dz: 1 }, nameAt), { pos: P(10, 69, 11), name: "grass_block" });
  assert.deepEqual(aimAt("ahead", P(10, 70, 10), { dx: 1, dz: 0 }, nameAt), { pos: P(11, 70, 10), name: "wheat" });
  assert.deepEqual(aimAt("here", P(10, 70, 10), { dx: 1, dz: 0 }, nameAt), { pos: P(10, 69, 10), name: "grass_block" });
});

// ---- the wire ----

const ok = (o: object) => parseFrame(JSON.stringify({ type: "intent", id: "1", ...o })).ok;

test("parseFrame: use takes a handle or where (never both, never neither), hunt an animal, smelt an item", () => {
  assert.ok(ok({ intent: "use", where: "ahead", item: "wooden_hoe" }));
  assert.ok(ok({ intent: "use", where: "here" }));
  assert.ok(ok({ intent: "use", handle: "e12ab", item: "wheat" }));
  assert.ok(ok({ intent: "use", handle: "b12ab" }));
  assert.ok(!ok({ intent: "use" }));
  assert.ok(!ok({ intent: "use", handle: "e12ab", where: "ahead" }));
  assert.ok(!ok({ intent: "use", where: "behind" }));
  assert.ok(!ok({ intent: "use", handle: "home" }));
  assert.ok(!ok({ intent: "use", where: "ahead", x: 1 }));
  assert.ok(!ok({ intent: "use", where: "ahead", item: "Wheat Seeds" }));
  assert.ok(ok({ intent: "hunt", handle: "e12ab" }));
  assert.ok(!ok({ intent: "hunt", handle: "b12ab" }));
  assert.ok(!ok({ intent: "hunt" }));
  assert.ok(ok({ intent: "smelt", item: "beef", count: 8, fuel: "coal" }));
  assert.ok(ok({ intent: "smelt", item: "sand" }));
  assert.ok(!ok({ intent: "smelt" }));
  assert.ok(!ok({ intent: "smelt", item: "beef", count: 65 }));
  assert.ok(!ok({ intent: "smelt", item: "beef", handle: "e1ab" }));
});

test("dispatch: use and hunt are off with placing and want a live handle, smelt is not", () => {
  const stub = (placing: boolean) =>
    createDispatcher(
      {
        inGame: () => true, fighting: () => false, danger: () => false, busy: () => false, canSee: () => true, vitals: () => ({ health: 20, food: 20 }),
        comeTo: () => new Promise<never>(() => {}), follow: () => {}, guard: () => new Promise<never>(() => {}), give: () => new Promise<never>(() => {}), goTo: () => new Promise<never>(() => {}),
        handleLabel: (h: string) => (h === "e3ab" ? "a cow" : null),
        observe: () => ({ health: 20, food: 20, weather: "clear", where: "x", held: null, inv: {}, near: [], blocks: [] }),
        runTask: () => new Promise<never>(() => {}), runAction: () => new Promise<never>(() => {}),
        knowsItem: (i: string) => i !== "bogus", recipe: () => null, stash: () => ({ items: {}, fresh: true, looked: "never" }), equip: () => true,
        placementOn: () => placing, canExplore: () => true, say: () => "sent", stop: () => {}, interrupt: () => {},
      } as never,
      new EventLog()
    );
  assert.deepEqual(stub(false).handle({ intent: "use", where: "ahead" }), { kind: "rejected", reason: "not_enabled" });
  assert.deepEqual(stub(false).handle({ intent: "hunt", handle: "e3ab" }), { kind: "rejected", reason: "not_enabled" });
  assert.deepEqual(stub(true).handle({ intent: "hunt", handle: "e9zz" }), { kind: "rejected", reason: "stale_handle" });
  assert.deepEqual(stub(true).handle({ intent: "use", handle: "e9zz" }), { kind: "rejected", reason: "stale_handle" });
  assert.deepEqual(stub(true).handle({ intent: "use", where: "ahead", item: "bogus" }), { kind: "rejected", reason: "unknown_item" });
  assert.equal(stub(true).handle({ intent: "use", where: "ahead", item: "wooden_hoe" }).kind, "accepted");
  assert.equal(stub(true).handle({ intent: "hunt", handle: "e3ab" }).kind, "accepted");
  assert.deepEqual(stub(true).handle({ intent: "smelt", item: "bogus" }), { kind: "rejected", reason: "unknown_item" });
  assert.equal(stub(false).handle({ intent: "smelt", item: "beef" }).kind, "accepted");
});
