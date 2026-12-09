import assert from "node:assert/strict";
import { test } from "node:test";
import { createDispatcher, type BodyControl } from "../src/api/dispatch";
import { EventLog } from "../src/api/events";
import { DETAIL_MAX, endFields, withTail } from "../src/api/events";
import { parseFrame } from "../src/api/protocol";
import { base, parseBase, pruneBase, resetBase, setBase } from "../src/lib/base";
import { BED_NEAR, DROPS_LAST_MS, deathNote, deathSite, dropsLeft, noteDeath, resetDeathSite, respawnWords } from "../src/behaviors/death-site";
import { HANDLE_SHAPE, isPlace } from "../src/senses/handles";
import { chaseFor, chooseStance, corneredStance, leashFor } from "../src/behaviors/stance";
import { threatening } from "../src/behaviors/danger";
import { wakeReason } from "../src/mcp/wait";
import { TOOLS } from "../src/mcp/tools";
import { buildIntent, REJECTS, skillsTable } from "../src/mcp/skills";

const parse = (o: object) => parseFrame(JSON.stringify({ type: "intent", id: "a", ...o }));

test("through_night is a boolean on the four open-ground jobs and nowhere else", () => {
  for (const o of [{ intent: "task", name: "get_wood" }, { intent: "explore", dir: "north" }, { intent: "clear_trees" }, { intent: "collect", handle: "b1ab" }]) {
    assert.equal(parse({ ...o, through_night: true }).ok, true, o.intent);
    assert.equal(parse({ ...o, through_night: "yes" }).ok, false, o.intent);
  }
  assert.equal(parse({ intent: "tunnel", through_night: true }).ok, false);
  assert.equal(parse({ intent: "dig_down", through_night: true }).ok, false);
});

test("death is a place handle for go_to and collect, never for a near or a block-only verb", () => {
  assert.ok(isPlace("death"));
  assert.match("death", HANDLE_SHAPE);
  assert.equal(parse({ intent: "go_to", handle: "death" }).ok, true);
  assert.equal(parse({ intent: "collect", handle: "death" }).ok, true);
  assert.equal(parse({ intent: "pick_up", handle: "death" }).ok, false);
  assert.equal(parse({ intent: "task", name: "get_wood", near: "death" }).ok, false);
});

function body(over: Partial<BodyControl> = {}): BodyControl {
  return {
    inGame: () => true, fighting: () => false, danger: () => false, busy: () => false, canSee: () => true,
    vitals: () => ({ health: 20, food: 20 }), comeTo: () => new Promise(() => {}), follow() {}, guard: () => new Promise(() => {}),
    give: () => new Promise(() => {}), goTo: () => new Promise(() => {}), handleLabel: () => "where it died", observe: () => ({} as never),
    runTask: () => new Promise(() => {}), runAction: () => new Promise(() => {}), carries: () => 0, knowsItem: () => true, say: () => "sent",
    announce() {}, stop() {}, interrupt() {}, placementOn: () => true, canExplore: () => true, recipe: () => null, stash: () => ({} as never),
    equip: () => true, goToPoint: () => new Promise(() => {}), ...over,
  } as BodyControl;
}

test("near dusk an open-ground job is refused night unless it carries through_night; underground and chat are not", () => {
  const d = createDispatcher(body({ duskBlocks: () => true }), new EventLog());
  const r = d.handle({ intent: "clear_trees" });
  assert.equal(r.kind, "rejected");
  assert.equal(r.kind === "rejected" && r.reason, "night");
  assert.match(r.kind === "rejected" ? (r.detail ?? "") : "", /through_night/);
  assert.equal(d.handle({ intent: "clear_trees", through_night: true }).kind, "accepted");
  const e = createDispatcher(body({ duskBlocks: () => true }), new EventLog());
  assert.equal(e.handle({ intent: "task", name: "get_wood" }, "Sam").kind, "accepted"); // a player asked in chat
  const f = createDispatcher(body({ duskBlocks: () => true }), new EventLog());
  assert.equal(f.handle({ intent: "tunnel" }).kind, "accepted"); // not an open-ground job
  const g = createDispatcher(body({ duskBlocks: () => false }), new EventLog());
  assert.equal(g.handle({ intent: "explore", dir: "north" }).kind, "accepted");
});

test("status carries time to night, the dusk event wakes wait, and the mind is told how to answer", () => {
  const d = createDispatcher(body({ nightIn: () => "about two minutes" }), new EventLog());
  assert.equal(d.snapshot().nightIn, "about two minutes");
  assert.equal(createDispatcher(body(), new EventLog()).snapshot().nightIn, undefined);
  assert.equal(wakeReason({ seq: 1, ts: 0, event: "dusk", in: "about two minutes" }), "dusk");
  assert.ok(REJECTS.night && /through_night/.test(REJECTS.night));
  const act = TOOLS.find((t) => t.name === "act")!;
  assert.ok("through_night" in act.shape);
  assert.deepEqual(buildIntent("clear_trees", { through_night: true }), { ok: true, fields: { intent: "clear_trees", through_night: true } });
  const b = buildIntent("tunnel", { through_night: true });
  assert.equal(b.ok, false);
  const table = skillsTable();
  assert.ok(table.other.dusk);
  assert.ok(table.other.death);
  assert.ok("night" in table.actions.task.refused_with);
});

test("died carries how long the drops last, where it came back and where that is", () => {
  const log = new EventLog();
  const d = createDispatcher(body(), log);
  d.died("near to the north of home, on the surface", "mob", { drops_last: "about five minutes", respawn: "at the world spawn", now: "a long way to the south of home, on the surface" });
  const e = log.since(0).events[0];
  assert.equal(e.respawn, "at the world spawn");
  assert.equal(e.drops_last, "about five minutes");
  assert.match(String(e.now), /a long way/);
});

test("the death spot counts down the drops in words and says where it respawned", () => {
  resetDeathSite();
  assert.equal(deathSite(), null);
  assert.equal(deathNote(), undefined);
  noteDeath({ x: 10, y: 64, z: 10 }, 1_000);
  assert.deepEqual(deathSite(), { x: 10, y: 64, z: 10 });
  assert.equal(dropsLeft(0), "what it dropped there lasts about five more minutes");
  assert.equal(dropsLeft(DROPS_LAST_MS - 130_000), "what it dropped there lasts about three more minutes");
  assert.equal(dropsLeft(DROPS_LAST_MS - 30_000), "what it dropped there is about to go");
  assert.match(dropsLeft(DROPS_LAST_MS + 1), /gone/);
  for (const t of [0, 100_000, 290_000, 400_000]) assert.doesNotMatch(dropsLeft(t), /\d/);
  const bed = [{ x: 3, y: 68, z: -28 }, { x: 4, y: 68, z: -28 }];
  assert.equal(respawnWords({ x: 3.5, y: 68, z: -26.5 }, bed), "at its bed");
  assert.equal(respawnWords({ x: 3, y: 68, z: -28 - BED_NEAR - 1 }, bed), "at the world spawn");
  assert.equal(respawnWords({ x: -9.5, y: 68, z: -17.5 }, bed), "at the world spawn");
  resetDeathSite();
});

test("a pillager is closed on when alone and healthy, from further than a skeleton, and fought when cornered", () => {
  const me = { health: 20, weapon: "stone_sword", armour: 0, x: 0, y: 0, z: 0 };
  const at = (name: string, x: number) => ({ id: 1, name, x, y: 0, z: 0 });
  assert.equal(chooseStance(me, [at("pillager", 18)], false).act, "fight");
  assert.equal(chooseStance(me, [at("pillager", 24)], false).act, "flee");
  assert.equal(chooseStance(me, [at("skeleton", 18)], false).act, "flee");
  assert.equal(chooseStance(me, [at("pillager", 10), at("pillager", 12)], false).act, "flee"); // a patrol is run from
  assert.equal(chooseStance({ ...me, weapon: null }, [at("pillager", 10)], false).act, "flee");
  assert.equal(chooseStance({ ...me, health: 12 }, [at("pillager", 10)], false).act, "flee");
  assert.equal(chaseFor("pillager"), 20);
  assert.equal(chaseFor("skeleton"), 8);
  assert.ok(leashFor("pillager", false, 16, 14) > leashFor("skeleton", false, 16, 14));
  assert.equal(corneredStance(me, [at("pillager", 5)])?.act, "fight");
  assert.equal(corneredStance(me, [at("vindicator", 5)]), null);
  assert.equal(threatening({ x: 0, y: 0, z: 0 }, [at("pillager", 21)], false).length, 1);
  assert.equal(threatening({ x: 0, y: 0, z: 0 }, [at("vindicator", 21)], false).length, 0);
});

test("a base entry the world no longer has is dropped, the bed and table are only reported, an unloaded cell drops nothing", () => {
  resetBase();
  const p = (x: number) => ({ x, y: 64, z: 0 });
  setBase({ bed: [p(0), p(1)], craftingTable: p(2), furnaces: [p(3), p(4)], stashChests: [p(5), p(6), p(7)] });
  const world: Record<string, string | null> = { "0": "red_bed", "2": "crafting_table", "3": "furnace", "4": "air", "5": "chest", "6": null, "7": "oak_planks" };
  const found = pruneBase((q) => world[String(q.x)] ?? null);
  assert.deepEqual(found.sort(), ["a chest gone, dropped", "a furnace gone, dropped"]);
  assert.deepEqual(base.furnaces.map((v) => v.x), [3]);
  assert.deepEqual(base.stashChests.map((v) => v.x), [5, 6]); // 6 is not loaded: kept
  assert.deepEqual(pruneBase((q) => world[String(q.x)] ?? null), ["a chest gone, dropped"].slice(0, 0));
  world["0"] = "air";
  assert.deepEqual(pruneBase((q) => world[String(q.x)] ?? null), ["the bed is gone"]);
  assert.equal(base.bed[0].x, 0); // not dropped
  resetBase();
  assert.deepEqual(pruneBase(() => "air"), []); // the default home is never pruned
});

test("pruning writes the same file format", async () => {
  resetBase();
  const p = (x: number) => ({ x, y: 64, z: 0 });
  setBase({ bed: [p(0), p(1)], craftingTable: p(2), furnaces: [p(3)], stashChests: [p(5)] });
  pruneBase((q) => (q.x === 5 ? "air" : "chest"));
  const rec = parseBase(JSON.stringify({ bed: base.bed, craftingTable: base.craftingTable, furnaces: base.furnaces, stashChests: base.stashChests }));
  assert.ok(rec);
  assert.equal(rec!.stashChests.length, 0);
  resetBase();
});

test("the direction at the end of a long detail survives the 120-character cut", () => {
  const cause = "stuck in the water twice while walking to the place it died, the way on crosses water and then some more words";
  const tail = "the place it died is still a long way to the north-east";
  const d = endFields({ detail: withTail(cause, tail) }).detail!;
  assert.ok(d.length <= DETAIL_MAX);
  assert.ok(d.endsWith("north-east"), d);
  const short = withTail("no progress", "it is still far to the south");
  assert.equal(short, "no progress; it is still far to the south");
  const need = withTail("it needs its own bed and crafting table and chest set down within a few blocks", "clear ground is a short walk to the north-east");
  assert.ok(endFields({ detail: need }).detail!.endsWith("north-east"), need);
});
