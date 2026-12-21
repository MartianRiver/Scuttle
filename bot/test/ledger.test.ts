import assert from "node:assert/strict";
import { test } from "node:test";
import { LedgerCache } from "../src/lib/ledger-cache";
import { assemble, ownerAt, parseReply, parseStatus, worldNameOf, type ChunkData, type Page } from "../src/lib/ledger-codec";
import { Ledger, probeStatus, readChunk } from "../src/lib/ledger";
import { fakePlugin, KID, SELF } from "./ledger-fake";

const page = (over: Partial<Page> = {}): Page => ({ rev: 1, old: false, page: 0, pages: 1, owners: [KID, "?", SELF], runs: [], ...over });
const line = (o: object) => JSON.stringify({ v: 1, state: "ok", ...o });

test("status: only the one-line JSON means the ledger exists", () => {
  assert.deepEqual(parseStatus('{"v":1,"installed":5,"oldTicks":72000,"tracked":3,"entries":9}'), { installed: 5, oldTicks: 72000, tracked: 3, entries: 9 });
  for (const bad of ["", "Unknown subcommand", "Unknown or incomplete command", '{"v":2,"installed":5,"oldTicks":1,"tracked":1,"entries":1}', '{"v":1,"installed":"x"}', "[1]", "{"]) assert.equal(parseStatus(bad), null, bad);
  assert.equal(parseStatus("x".repeat(5000)), null);
});

test("a chunk reply: unloaded, error, ok; anything malformed is null", () => {
  assert.deepEqual(parseReply('{"v":1,"state":"unloaded"}'), { state: "unloaded" });
  assert.deepEqual(parseReply('{"v":1,"state":"error","detail":"no such world"}'), { state: "error", detail: "no such world" });
  const ok = parseReply(line({ rev: 4, old: true, page: 0, pages: 1, owners: [KID], runs: [1, 2, -60, 3, 0] }));
  assert.deepEqual(ok, { state: "ok", rev: 4, old: true, page: 0, pages: 1, owners: [KID], runs: [1, 2, -60, 3, 0] });
  assert.equal(parseReply(line({ rev: 1, old: false, page: 0, pages: 1, owners: [], runs: [1, 2, 3, 4] })), null); // not a multiple of five
  assert.equal(parseReply(line({ rev: 1, old: false, page: 0, pages: 1, runs: [] })), null); // page 0 carries the palette
  assert.equal(parseReply(line({ rev: 1, old: false, page: 2, pages: 2, runs: [] })), null);
  assert.equal(parseReply(line({ rev: 1, old: false, page: 0, pages: 1, owners: [KID], runs: [1.5, 0, 0, 1, 0] })), null);
  assert.equal(parseReply('{"v":1,"state":"weird"}'), null);
  assert.equal(parseReply("not json"), null);
});

test("pages put together, with negative y; a rev change between pages is a stale read", () => {
  const a = page({ pages: 2, runs: [3, 4, -64, 5, 0] });
  const b = page({ page: 1, pages: 2, owners: null, runs: [3, 4, 70, 2, 1, 15, 15, 10, 1, 2] });
  const data = assemble([a, b]) as ChunkData;
  assert.equal(data.cols.get(3 * 16 + 4)?.length, 2);
  assert.equal(ownerAt(data, { x: 3, y: -64, z: 4 }, SELF), "player");
  assert.equal(ownerAt(data, { x: 3, y: -60, z: 4 }, SELF), "player"); // the run's last block
  assert.equal(ownerAt(data, { x: 3, y: -59, z: 4 }, SELF), "none"); // one past it
  assert.equal(ownerAt(data, { x: 3, y: 71, z: 4 }, SELF), "player"); // "?" is a player's
  assert.equal(ownerAt(data, { x: 15, y: 10, z: 15 }, SELF), "self");
  assert.equal(assemble([a, { ...b, rev: 2 }]), "stale");
  assert.equal(assemble([a]), null); // a page is missing
  assert.equal(assemble([page({ runs: [16, 0, 0, 1, 0] })]), null); // x out of the chunk
  assert.equal(assemble([page({ runs: [0, 0, 0, 0, 0] })]), null); // empty run
  assert.equal(assemble([page({ runs: [0, 0, 0, 1, 9] })]), null); // owner not in the palette
});

test("ownerAt: self by uuid in any case and with or without dashes, chunk-local x and z for negative blocks", () => {
  const data = assemble([page({ runs: [15, 15, 0, 1, 2, 0, 0, 0, 1, 0] })]) as ChunkData;
  assert.equal(ownerAt(data, { x: -1, y: 0, z: -1 }, SELF.toUpperCase()), "self"); // block -1 is local 15 of chunk -1
  assert.equal(ownerAt(data, { x: -1, y: 0, z: -1 }, SELF.replace(/-/g, "")), "self");
  assert.equal(ownerAt(data, { x: -1, y: 0, z: -1 }, null), "player");
  assert.equal(ownerAt(data, { x: -16, y: 0, z: -16 }, SELF), "player");
});

test("world names: the three dimensions, with or without the namespace; anything else has none", () => {
  assert.equal(worldNameOf("overworld"), "world");
  assert.equal(worldNameOf(undefined), "world");
  assert.equal(worldNameOf("minecraft:the_nether"), "world_nether");
  assert.equal(worldNameOf("the_end"), "world_the_end");
  assert.equal(worldNameOf("minecraft:custom"), null);
});

test("cache: a read is good for 45 s, due for a refresh after 15 s, and unloaded or never read is unknown", () => {
  const c = new LedgerCache(15_000, 45_000);
  const data = assemble([page({ old: true, runs: [5, 5, 60, 2, 0] })]) as ChunkData;
  const p = { x: 5, y: 60, z: 5 };
  assert.equal(c.cellAt("world", p, SELF, 0).known, false); // never read
  assert.equal(c.stale("world", 0, 0, 0), true);
  c.put("world", 0, 0, data, 1000);
  assert.deepEqual(c.cellAt("world", p, SELF, 1000), { known: true, old: true, owner: "player" });
  assert.equal(c.stale("world", 0, 0, 1000 + 15_000), false);
  assert.equal(c.stale("world", 0, 0, 1000 + 15_001), true); // stale, but the cell still answers
  assert.equal(c.cellAt("world", p, SELF, 1000 + 45_000).known, true);
  assert.equal(c.cellAt("world", p, SELF, 1000 + 45_001).known, false); // too old: unknown
  assert.equal(c.cellAt("world_nether", p, SELF, 1000).known, false); // another world
  c.put("world", 0, 0, "unloaded", 2000);
  assert.equal(c.cellAt("world", p, SELF, 2000).known, false);
  assert.equal(c.expired("world", 0, 0, 2000), true);
});

test("cache: the oldest chunks go first past its cap", () => {
  const c = new LedgerCache();
  for (let i = 0; i < 700; i++) c.put("world", i, 0, "unloaded", i);
  assert.equal(c.stale("world", 0, 0, 0), true); // the first is gone
  assert.equal(c.stale("world", 699, 0, 699), false);
});

test("readChunk walks every page in order and puts them together", async () => {
  const runs = [1, 1, 64, 1, 0, 2, 2, 65, 1, 0, 3, 3, 66, 1, 0];
  const plugin = fakePlugin({ "0,0": { owners: [KID], runs, perPage: 1 } });
  const data = (await readChunk(plugin.send, "world", 0, 0)) as ChunkData;
  assert.deepEqual(plugin.log, [0, 1, 2].map((i) => `scuttle ledger chunk world 0 0 ${i}`));
  assert.equal(ownerAt(data, { x: 3, y: 66, z: 3 }, SELF), "player");
});

test("readChunk: a rev change between pages is read again; a chunk that keeps changing, an error or a bad line is null", async () => {
  let calls = 0;
  const flaky = async (cmd: string): Promise<string> => {
    calls++;
    const pageNo = Number(cmd.split(" ")[6]);
    // the first read: page 1 comes back with another rev
    const rev = calls === 2 ? 9 : 1;
    return line({ rev, old: false, page: pageNo, pages: 2, ...(pageNo === 0 && { owners: [KID] }), runs: [] });
  };
  assert.notEqual(await readChunk(flaky, "world", 0, 0), null);
  assert.equal(calls, 4); // two tries of two pages

  let n = 0;
  const churn = async (cmd: string): Promise<string> => line({ rev: n++, old: false, page: Number(cmd.split(" ")[6]), pages: 2, owners: [KID], runs: [] });
  assert.equal(await readChunk(churn, "world", 0, 0), null);

  assert.equal(await readChunk(fakePlugin({ "0,0": { error: "boom" } }).send, "world", 0, 0), null);
  assert.equal(await readChunk(async () => "Unknown subcommand", "world", 0, 0), null);
  assert.equal(await readChunk(fakePlugin({ "0,0": { unloaded: true } }).send, "world", 0, 0), "unloaded");
});

test("probeStatus: answers, or not (no plugin, a thrown connection)", async () => {
  assert.notEqual(await probeStatus(fakePlugin().send), null);
  assert.equal(await probeStatus(fakePlugin({}, false).send), null);
  assert.equal(await probeStatus(async () => Promise.reject(new Error("RCON not configured"))), null);
});

function ledgerOver(plugin: ReturnType<typeof fakePlugin>, clock: { t: number }, over: Partial<ConstructorParameters<typeof Ledger>[0]> = {}) {
  const warns: string[] = [];
  const ledger = new Ledger({ send: plugin.send, world: () => "world", self: () => SELF, center: () => ({ x: 8, y: 64, z: 8 }), now: () => clock.t, warn: (m) => warns.push(m), ...over });
  return { ledger, warns };
}

test("keeper: reads the 5 by 5 chunks round the body a few at a time, then only what has gone stale", async () => {
  const plugin = fakePlugin();
  const clock = { t: 0 };
  const { ledger } = ledgerOver(plugin, clock);
  await ledger.sweep();
  assert.equal(plugin.log.length, 6); // six a pass, nearest first
  assert.ok(plugin.log[0].endsWith("chunk world 0 0 0"));
  for (let i = 0; i < 4; i++) await ledger.sweep();
  assert.equal(plugin.log.length, 25);
  await ledger.sweep();
  assert.equal(plugin.log.length, 25); // all fresh: nothing to do
  clock.t = 16_000;
  await ledger.sweep();
  assert.equal(plugin.log.length, 31); // stale again: refreshed
});

test("keeper: passes never overlap, and a failed read leaves the chunk to go stale and warns once a minute", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const plugin = fakePlugin();
  const slow = async (c: string) => (await gate, plugin.send(c));
  const clock = { t: 0 };
  const a = ledgerOver(plugin, clock, { send: slow });
  const first = a.ledger.sweep();
  const second = a.ledger.sweep(); // returns at once: one is running
  await second;
  release();
  await first;
  assert.equal(plugin.log.length, 6);

  const down = ledgerOver(plugin, clock, { send: async () => Promise.reject(new Error("connect ECONNREFUSED")) });
  await down.ledger.sweep();
  await down.ledger.sweep();
  assert.equal(down.warns.length, 1);
  assert.equal(down.ledger.cellAt({ x: 1, y: 1, z: 1 }).known, false);
  clock.t = 61_000;
  await down.ledger.sweep();
  assert.equal(down.warns.length, 2);
});

test("warm: reads a stale chunk once, shares a read in flight, does nothing when fresh, gives up after the timeout", async () => {
  const plugin = fakePlugin({ "0,0": { owners: [KID], runs: [4, 4, 60, 1, 0] } });
  const clock = { t: 0 };
  const { ledger } = ledgerOver(plugin, clock);
  const p = { x: 4, y: 60, z: 4 };
  assert.equal(ledger.needsWarm(p), true);
  await Promise.all([ledger.warm(p), ledger.warm(p)]);
  assert.equal(plugin.log.length, 1);
  assert.deepEqual(ledger.cellAt(p), { known: true, old: false, owner: "player" });
  assert.equal(ledger.needsWarm(p), false);
  await ledger.warm(p);
  assert.equal(plugin.log.length, 1);
  clock.t = 20_000;
  assert.equal(ledger.needsWarm(p), true);

  const hung = ledgerOver(plugin, { t: 0 }, { send: () => new Promise<string>(() => {}) });
  const t0 = Date.now();
  await hung.ledger.warm(p, 30);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(hung.ledger.cellAt(p).known, false);
});

test("warm with a door's max age re-reads a chunk the keeper's ttl still calls fresh", async () => {
  const plugin = fakePlugin({ "0,0": { owners: [KID], runs: [4, 4, 60, 1, 0] } });
  const clock = { t: 0 };
  const { ledger } = ledgerOver(plugin, clock);
  const p = { x: 4, y: 60, z: 4 };
  await ledger.warm(p);
  assert.equal(plugin.log.length, 1);
  clock.t = 1_000;
  assert.equal(ledger.needsWarm(p, 2_000), false);
  clock.t = 3_000;
  assert.equal(ledger.needsWarm(p), false); // fresh by the ttl
  assert.equal(ledger.needsWarm(p, 2_000), true);
  await ledger.warm(p, 1500, 2_000);
  assert.equal(plugin.log.length, 2);
});

test("a chunk asked about outside the body's five by five is kept fresh too", async () => {
  const plugin = fakePlugin();
  const clock = { t: 0 };
  const { ledger } = ledgerOver(plugin, clock);
  assert.equal(ledger.cellAt({ x: 16 * 10, y: 64, z: 0 }).known, false); // far east: unknown, and now wanted
  for (let i = 0; i < 6; i++) await ledger.sweep(); // the near ones first, then the asked one
  assert.ok(plugin.log.some((c) => c.endsWith("chunk world 10 0 0")));
  assert.equal(ledger.cellAt({ x: 16 * 10, y: 64, z: 0 }).known, true);
});
