// The ledger rules in the policy (pure, over a made-up ledger), then the same rules end to end: a fake plugin behind the
// transport, the real Ledger, the real doors (dig(), placeBlock(), the pathfinder's breakGate).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot } from "mineflayer";
import type { Block } from "prismarine-block";
import { Vec3 } from "vec3";
import { madeInWay, safeToDig, turnedDown } from "../src/behaviors/dig-safety";
import { reverted } from "../src/behaviors/refused";
import { dig } from "../src/lib/collect";
import { breakGate, grants, hooks } from "../src/lib/gate";
import { Ledger } from "../src/lib/ledger";
import type { LedgerCell } from "../src/lib/ledger-codec";
import { ledgerWorld, setLedger } from "../src/lib/ledger-state";
import { placeBlock } from "../src/lib/place-block";
import { builtAt, check, provenanceAt, type NameAt, type Op, type Pos, type World } from "../src/lib/policy";
import { fakePlugin, KID, SELF, type FakeChunk } from "./ledger-fake";

const T: Pos = { x: 10, y: 70, z: 10 };
const key = (p: Pos) => `${p.x},${p.y},${p.z}`;
const at = (dx: number, dy: number, dz: number): Pos => ({ x: T.x + dx, y: T.y + dy, z: T.z + dz });
const grid = (put: Array<[Pos, string]> = []): NameAt => {
  const m = new Map(put.map(([p, n]) => [key(p), n]));
  return (p) => m.get(key(p)) ?? "stone";
};
const reason = (v: ReturnType<typeof check>) => (v.ok ? "ok" : v.reason);
const detail = (v: ReturnType<typeof check>) => (v.ok ? "" : v.detail);
const dig1: Op = { kind: "dig", pos: T, job: "t" };

const NONE: LedgerCell = { known: true, old: false, owner: "none" };
const PLAYER: LedgerCell = { known: true, old: false, owner: "player" };
const SELFC: LedgerCell = { known: true, old: false, owner: "self" };
const UNK: LedgerCell = { known: false };
const OLD: LedgerCell = { known: true, old: true, owner: "none" };
const cells = (table: Array<[Pos, LedgerCell]>, dflt: LedgerCell = NONE) => {
  const m = new Map(table.map(([p, c]) => [key(p), c]));
  return (p: Pos): LedgerCell => m.get(key(p)) ?? dflt;
};
const lw = (over: Partial<World> & { ledger: World["ledger"] }): World => ({ nameAt: grid(), ...over });

test("off: the name guess is the rule, as before", () => {
  assert.equal(reason(check(dig1, { nameAt: grid([[T, "stone_bricks"]]) })), "player_built");
  assert.equal(reason(check(dig1, { nameAt: grid() })), "ok");
  assert.deepEqual(ledgerWorld(), {});
});

test("unknown cell: refused as unknown, in words", () => {
  const v = check(dig1, lw({ ledger: cells([[T, UNK]]) }));
  assert.equal(reason(v), "unknown");
  assert.match(detail(v), /cannot tell who built there/);
  // a block the made radius would have to read, in a chunk it cannot read
  const near = check(dig1, lw({ ledger: cells([[at(2, 0, 0), UNK]]) }));
  assert.equal(reason(near), "unknown");
  assert.match(detail(near), /cannot tell who built/);
  // air in an unread chunk is not a block anyone built
  assert.equal(reason(check(dig1, lw({ nameAt: grid([[at(2, 0, 0), "air"]]), ledger: cells([[at(2, 0, 0), UNK]]) }))), "ok");
});

test("fresh ground: the ledger is the whole rule, whatever the block is called", () => {
  // a stronghold's stone bricks and a village's planks are natural here
  assert.equal(reason(check(dig1, lw({ nameAt: grid([[T, "stone_bricks"], [at(1, 0, 0), "oak_planks"], [at(0, 1, 0), "chest"]]), ledger: cells([]) }))), "ok");
  // a kid's plain stone is player-built
  const theirs = check(dig1, lw({ ledger: cells([[T, PLAYER]]) }));
  assert.equal(reason(theirs), "player_built");
  assert.match(detail(theirs), /a player built this/);
  assert.equal(reason(check(dig1, lw({ ledger: cells([[T, PLAYER]]), granted: () => true }))), "ok");
  // self reads as own
  assert.equal(reason(check(dig1, lw({ nameAt: grid([[T, "cobblestone"]]), ledger: cells([[T, SELFC]]) }))), "ok");
  // a cell the ledger says was placed but is air now is nobody's
  assert.equal(provenanceAt(T, "air", lw({ ledger: cells([[T, PLAYER]]) })), "natural");
  // the server's undone-digs zones still apply on top
  assert.equal(reason(check(dig1, lw({ ledger: cells([]), zonesAt: () => ["reverted" as const] }))), "protected");
  assert.equal(provenanceAt(T, "stone", lw({ ledger: cells([]), zonesAt: () => ["made" as const] })), "player");
});

test("fresh ground: the made radius counts ledger-player blocks in the same cube and column, not names", () => {
  assert.equal(reason(check(dig1, lw({ ledger: cells([[at(3, 0, 0), PLAYER]]) }))), "player_built");
  assert.equal(reason(check(dig1, lw({ ledger: cells([[at(4, 0, 0), PLAYER]]) }))), "ok"); // past the radius
  assert.equal(reason(check(dig1, lw({ ledger: cells([[at(1, 12, 1), PLAYER]]) }))), "player_built"); // a roof over the column
  assert.equal(reason(check(dig1, lw({ ledger: cells([[at(2, 13, 0), PLAYER]]) }))), "ok");
  assert.equal(reason(check(dig1, lw({ nameAt: grid([[at(2, 0, 0), "oak_planks"]]), ledger: cells([]) }))), "ok"); // names are off
  assert.equal(reason(check(dig1, lw({ ledger: cells([[at(2, 0, 0), PLAYER]]), isOwn: (p) => key(p) === key(at(2, 0, 0)) }))), "ok"); // the body's own
  assert.equal(reason(check(dig1, lw({ ledger: cells([[at(2, 0, 0), PLAYER]]), granted: (p) => key(p) === key(at(2, 0, 0)) }))), "ok");
  assert.equal(reason(check(dig1, lw({ nameAt: grid([[at(2, 0, 0), "air"]]), ledger: cells([[at(2, 0, 0), PLAYER]]) }))), "ok"); // cleared since
});

test("old ground, strict: nothing is dug unless a player asked; the body's own blocks still come up", () => {
  const w = lw({ ledger: cells([[T, OLD]]) });
  const v = check(dig1, w);
  assert.equal(reason(v), "player_built");
  assert.match(detail(v), /ground players built on; it needs someone to ask/);
  assert.equal(reason(check(dig1, { ...w, granted: () => true })), "ok");
  assert.equal(reason(check(dig1, { ...w, nameAt: grid([[T, "crafting_table"]]), isOwn: (p) => key(p) === key(T) })), "ok"); // pick_up of its own table
  assert.equal(reason(check(dig1, lw({ ledger: cells([[T, { known: true, old: true, owner: "self" }]]) }))), "ok");
});

test("old ground, heuristic: fresh-ground rules plus the name guess", () => {
  const w = (over: Partial<World> = {}): World => ({ ...lw({ ledger: cells([[T, OLD]]), oldGround: "heuristic" }), ...over });
  assert.equal(reason(check(dig1, w())), "ok");
  assert.equal(reason(check(dig1, w({ nameAt: grid([[T, "oak_planks"]]) }))), "player_built");
  assert.equal(reason(check(dig1, w({ ledger: cells([[T, { known: true, old: true, owner: "player" }]]) }))), "player_built");
});

test("an old-ground block beside fresh ground counts as a build by its name or the ledger, not as a wall of stone", () => {
  const old = (p: Pos): LedgerCell => (p.x >= 12 ? OLD : NONE);
  assert.equal(reason(check(dig1, lw({ ledger: old }))), "ok");
  assert.equal(reason(check(dig1, lw({ nameAt: grid([[at(3, 0, 0), "oak_planks"]]), ledger: old }))), "player_built");
});

test("builtAt: one cell, ledger or names", () => {
  assert.equal(builtAt(T, "oak_planks", {}), "made");
  assert.equal(builtAt(T, "stone", {}), null);
  assert.equal(builtAt(T, "oak_planks", { ledger: () => NONE }), null);
  assert.equal(builtAt(T, "stone", { ledger: () => PLAYER }), "made");
  assert.equal(builtAt(T, "stone", { ledger: () => UNK }), "unknown");
  assert.equal(builtAt(T, "air", { ledger: () => UNK }), null);
});

const floorAt = at(0, -1, 0);
const fill: Op = { kind: "place", pos: T, against: floorAt, block: "dirt", job: "j" };
const pw = (over: Partial<World> & { ledger: World["ledger"] }): World => ({ nameAt: grid([[T, "air"]]), solidAt: (p) => key(p) === key(floorAt), ...over });

test("place: the cell filled and the made radius follow the same rules", () => {
  assert.equal(reason(check(fill, pw({ ledger: cells([]) }))), "ok");
  const unk = check(fill, pw({ ledger: cells([[T, UNK]]) }));
  assert.equal(reason(unk), "unknown");
  assert.match(detail(unk), /cannot tell who built/);
  // old ground: refused, unless asked, or an undo putting back what the body itself dug
  const old = pw({ ledger: cells([[T, OLD]]) });
  assert.equal(reason(check(fill, old)), "player_built");
  assert.equal(reason(check(fill, { ...old, granted: () => true })), "ok");
  assert.equal(reason(check(fill, { ...old, bodyDug: () => true })), "ok");
  assert.equal(reason(check(fill, pw({ ledger: cells([[T, OLD]]), oldGround: "heuristic" }))), "ok");
  // air the ledger once had a block in is open to fill
  assert.equal(reason(check(fill, pw({ ledger: cells([[T, PLAYER]]) }))), "ok");
  // the hands count the radius, the stair's fill does not
  const near = pw({ ledger: cells([[at(2, 0, 0), PLAYER]]) });
  assert.equal(reason(check(fill, near)), "ok");
  assert.equal(reason(check({ ...fill, block: "cobblestone" }, near, { strict: true })), "player_built");
  assert.equal(reason(check({ ...fill, block: "cobblestone" }, pw({ ledger: cells([[at(2, 0, 0), UNK]]), nameAt: grid([[T, "air"], [at(2, 0, 0), "stone"]]) }), { strict: true })), "unknown");
});

test("use: a hoe on old ground or on a player's grass is refused, on fresh ground it is as before", () => {
  const till: Op = { kind: "use", use: "till", pos: T, block: "iron_hoe", job: "u" };
  const w = (ledger: World["ledger"]): World => ({ nameAt: grid([[T, "grass_block"], [at(0, 1, 0), "air"]]), ledger });
  assert.equal(reason(check(till, w(cells([])))), "ok");
  assert.equal(reason(check(till, w(cells([[T, OLD]])))), "player_built");
  assert.equal(reason(check(till, w(cells([[T, UNK]])))), "unknown");
  assert.equal(reason(check(till, w(cells([[T, PLAYER]])))), "player_built");
  assert.equal(reason(check(till, { ...w(cells([[T, OLD]])), granted: () => true })), "ok");
});

// ---- the planners' view (dig-safety) and the doors, over the real Ledger and a fake plugin ----

const NOW = () => Date.now();
const WHEN = (chunks: Record<string, FakeChunk>, oldGround: "strict" | "heuristic" = "strict") => {
  const plugin = fakePlugin(chunks);
  const ledger = new Ledger({ send: plugin.send, world: () => "world", self: () => SELF, center: () => T, now: NOW });
  setLedger(ledger, oldGround);
  return plugin;
};
const off = () => setLedger(null);
// local x 10, z 10 at y 70: the target; a kid's block three cells east, in the same chunk
const kidAt = (p: Pos): number[] => [p.x & 15, p.z & 15, p.y, 1, 0];

function fakeBot(put: Array<[Pos, string]> = []) {
  const names = new Map(put.map(([p, n]) => [key(p), n]));
  const blockAt = (v: Vec3): Block | null => {
    const name = names.get(key(v)) ?? "stone";
    return { name, type: name.length, position: new Vec3(v.x, v.y, v.z), boundingBox: name === "air" ? "empty" : "block", getProperties: () => ({}) } as unknown as Block;
  };
  const dug: string[] = [];
  const placed: string[] = [];
  const bot = {
    blockAt,
    entities: {},
    entity: {},
    targetDigBlock: null,
    heldItem: null,
    dig: async (b: Block) => void dug.push(key(b.position)),
    _placeBlockWithOptions: async (ref: Block, face: Vec3) => void placed.push(key(ref.position.plus(face))),
  } as unknown as Bot;
  return { bot, names, dug, placed, blockAt };
}
const at3 = (p: Pos) => new Vec3(p.x, p.y, p.z);
const why = (v: Awaited<ReturnType<typeof dig>>) => (v.ok ? "ok" : `${v.reason}: ${v.detail}`);

test("end to end: a fake plugin behind dig() — fresh, player, unknown, old, heuristic, a grant, a plugin that is down", async () => {
  reverted.forget(-1);
  grants.clear();
  const stone = [[T, "stone_bricks"], [at(1, 0, 0), "oak_planks"]] as Array<[Pos, string]>;
  try {
    // fresh ground: the stronghold's bricks and planks are natural, and the door asked the plugin first
    let plugin = WHEN({ "0,0": { owners: [KID], runs: [] } });
    let f = fakeBot(stone);
    assert.equal(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), "ok");
    assert.ok(plugin.log.some((c) => c === "scuttle ledger chunk world 0 0 0"));
    assert.deepEqual(f.dug, [key(T)]);

    // a kid placed the block
    plugin = WHEN({ "0,0": { owners: [KID], runs: [...kidAt(T)] } });
    f = fakeBot();
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), /^player_built: a player built this/);
    assert.deepEqual(f.dug, []);

    // a kid's block three cells away, and the ledger on the body's own placing (a grant for it lifts)
    WHEN({ "0,0": { owners: [KID, SELF], runs: [...kidAt(at(3, 0, 0))] } });
    f = fakeBot();
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), /^player_built: something a player built is too close/);
    WHEN({ "0,0": { owners: [KID, SELF], runs: [...kidAt(at(3, 0, 0)).slice(0, 4), 1] } });
    assert.equal(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), "ok"); // its own (self)

    // the chunk is not loaded on the server: don't touch
    WHEN({ "0,0": { unloaded: true } });
    f = fakeBot();
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), /^unknown: it cannot tell who built there/);

    // old ground: strict refuses, a grant for this player lifts, the heuristic setting digs natural stone but not planks
    WHEN({ "0,0": { old: true } });
    f = fakeBot();
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false, "job")), /^player_built: this is ground players built on; it needs someone to ask/);
    grants.add({ player: "p1", box: { min: at(-2, -2, -2), max: at(2, 2, 2) }, expires: Date.now() + 60_000, ops: ["dig"] }, Date.now());
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false, "job")), /^player_built/); // a grant serves its own player only: the job has none
    grants.clear();
    WHEN({ "0,0": { old: true } }, "heuristic");
    assert.equal(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), "ok");
    f = fakeBot([[T, "oak_planks"]]);
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), /^player_built/);

    // the plugin stops answering: the cell is unknown, never a guess
    const dead = new Ledger({ send: () => Promise.reject(new Error("connect ECONNREFUSED")), world: () => "world", self: () => SELF, center: () => T, now: NOW });
    setLedger(dead);
    f = fakeBot();
    assert.match(why(await dig(f.bot, f.blockAt(at3(T)) as Block, () => false)), /^unknown: it cannot tell who built there/);
  } finally {
    off();
    grants.clear();
  }
});

test("the planners say old ground in the policy's words, not that they cannot see", async () => {
  try {
    WHEN({ "0,0": { old: true } });
    await dig(fakeBot().bot, fakeBot().blockAt(at3(T)) as Block, () => false); // reads the chunk
    assert.equal(safeToDig(T, grid()), false);
    assert.deepEqual(turnedDown(T, grid()), { kind: "refused", detail: "this is ground players built on; it needs someone to ask" });
    WHEN({ "0,0": { unloaded: true } });
    await dig(fakeBot().bot, fakeBot().blockAt(at3(T)) as Block, () => false);
    assert.deepEqual(turnedDown(T, grid()), { kind: "blocked", detail: "it cannot tell who built there" });
  } finally {
    off();
  }
});

test("end to end: placeBlock asks the plugin first, and old ground refuses the hands", async () => {
  const mk = () => fakeBot([[at(0, 0, 0), "air"]]);
  try {
    WHEN({ "0,0": {} });
    let f = mk();
    const ref = f.blockAt(at3(floorAt)) as Block;
    await placeBlock(f.bot, ref, new Vec3(0, 1, 0), "dirt", "j");
    assert.deepEqual(f.placed, [key(T)]);

    const plugin = WHEN({ "0,0": { old: true } });
    f = mk();
    await assert.rejects(() => placeBlock(f.bot, f.blockAt(at3(floorAt)) as Block, new Vec3(0, 1, 0), "dirt", "j"), /player_built/);
    assert.deepEqual(f.placed, []);
    assert.ok(plugin.log.length > 0);
  } finally {
    off();
  }
});

test("pathfinder gate: reads the keeper's cache, refuses what it cannot tell and asks again once it can", async () => {
  try {
    const plugin = WHEN({ "0,0": { owners: [KID], runs: [...kidAt(at(1, 0, 0))] } });
    const f = fakeBot();
    const gate = breakGate(f.bot, "gather");
    const block = f.blockAt(at3(T)) as Block;
    assert.equal(gate(block), false); // nothing read yet: unknown
    await (async () => {
      const ledger = (await import("../src/lib/ledger-state")).live.ledger as Ledger;
      await ledger.sweep(); // the keeper
    })();
    assert.ok(plugin.log.length > 0);
    assert.equal(gate(block), false); // a kid's block beside it
    assert.equal(breakGate(f.bot, "gather")(f.blockAt(at3(at(8, 0, 0))) as Block), true);
  } finally {
    off();
  }
});

test("planners: a ledger-player stone is in the way, a stronghold's bricks are not, a cell it cannot read blocks the line", () => {
  try {
    const live = (c: LedgerCell) => ((p: Pos): LedgerCell => (key(p) === key(T) ? c : NONE));
    const ledger = (c: LedgerCell) => ({ cellAt: live(c), needsWarm: () => false, stop: () => {} }) as unknown as Ledger;
    setLedger(ledger(PLAYER));
    assert.equal(madeInWay(T, "stone")?.kind, "refused");
    setLedger(ledger(NONE));
    assert.equal(madeInWay(T, "stone_bricks"), null);
    assert.equal(safeToDig(T, grid([[T, "stone_bricks"], [at(1, 0, 0), "oak_planks"]])), true);
    setLedger(ledger(UNK));
    assert.equal(madeInWay(T, "stone")?.kind, "blocked");
    assert.equal(madeInWay(T, "air"), null);
    setLedger(ledger(OLD));
    assert.equal(safeToDig(T, grid()), false); // old ground, strict
    assert.equal(safeToDig(T, grid(), undefined, { allowMade: () => true }), true); // a grant
    assert.equal(hooks.isOwn(T, "stone"), false);
  } finally {
    off();
  }
});
