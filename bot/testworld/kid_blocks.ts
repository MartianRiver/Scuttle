// Drives two "kid" players through the plugin's placed-block ledger and checks `/scuttle ledger chunk`
// over RCON against what they did. Needs the plugin jar in the slot's server and a fresh stretch of world.
// The test world's __global__ region denies build and use, like the family server, so first give the stretch
// a region with build/use allowed (regions.yml entry, then `region load -w world`); the family server's
// physics and explosions are denied the same way. Run from bot/ (SCUTTLE_SLOT picks the server, ARENA the stretch):
//   npx tsx testworld/kid_blocks.ts build snap.json   place, break, pour, push, drop, blow up; save the answers
//   npx tsx testworld/kid_blocks.ts verify snap.json  after a restart: same answers back (no bot, forceloads the area)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import mineflayer, { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import { mcPort } from "./slot";

const say = (s: string) => process.stdout.write(s + "\n");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rcon = (cmd: string): string => execFileSync("python3", [path.join(__dirname, "rcon.py"), cmd]).toString().trim();

// a stretch of world nobody has built in; a multiple of 16, and a rerun needs a new one
const O = Number(process.env.ARENA ?? 640);
const C0 = O / 16;
const WORLD = "world";
const CHUNKS: [number, number][] = [];
for (let cx = C0 - 1; cx <= C0 + 2; cx++) for (let cz = C0 - 1; cz <= C0 + 2; cz++) CHUNKS.push([cx, cz]);

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  say(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : " " + detail}`);
};

interface Answer {
  state: string;
  rev?: number;
  old?: boolean;
  cells: Record<string, string>;
}

function fetchChunk(cx: number, cz: number): Answer {
  const cells: Record<string, string> = {};
  let owners: string[] = [];
  let pages = 1;
  let first: any;
  for (let page = 0; page < pages; page++) {
    const raw = rcon(`scuttle ledger chunk ${WORLD} ${cx} ${cz} ${page}`);
    if (raw.length > 3000) throw new Error(`reply over the cap: ${raw.length}`);
    const j = JSON.parse(raw);
    if (j.state !== "ok") return { state: j.state, cells };
    if (page === 0) {
      first = j;
      owners = j.owners;
      pages = j.pages;
    } else if (j.rev !== first.rev) {
      throw new Error("rev changed between pages");
    }
    const r: number[] = j.runs;
    for (let i = 0; i < r.length; i += 5)
      for (let k = 0; k < r[i + 3]; k++) cells[`${cx * 16 + r[i]},${r[i + 2] + k},${cz * 16 + r[i + 1]}`] = owners[r[i + 4]];
  }
  return { state: "ok", rev: first.rev, old: first.old, cells };
}

const at = (x: number, y: number, z: number) => `${x},${y},${z}`;
const cellsOf = (cx: number, cz: number) => fetchChunk(cx, cz).cells;
const isAir = (x: number, y: number, z: number) => rcon(`execute if block ${x} ${y} ${z} minecraft:air`).includes("passed");

async function snapshot(file: string) {
  const snap: Record<string, Answer> = {};
  for (const [cx, cz] of CHUNKS) {
    const a = fetchChunk(cx, cz);
    if (a.state === "ok") snap[`${cx},${cz}`] = a;
  }
  writeFileSync(file, JSON.stringify(snap));
  say(`saved ${Object.keys(snap).length} chunk answers, ${Object.values(snap).reduce((n, a) => n + Object.keys(a.cells).length, 0)} entries`);
}

async function verify(file: string) {
  const before: Record<string, Answer> = JSON.parse(readFileSync(file, "utf8"));
  rcon(`forceload add ${O - 16} ${O - 16} ${O + 47} ${O + 47}`);
  await sleep(6000);
  for (const [key, a] of Object.entries(before)) {
    const [cx, cz] = key.split(",").map(Number);
    const now = fetchChunk(cx, cz);
    check(`chunk ${key} survives`, now.state === "ok" && JSON.stringify(now.cells) === JSON.stringify(a.cells), `state ${now.state}`);
    check(`chunk ${key} rev kept`, now.rev === a.rev, `${now.rev} vs ${a.rev}`);
    check(`chunk ${key} old flag kept (${a.old})`, now.old === a.old, `${now.old}`);
  }
  rcon(`forceload remove all`);
  say(rcon("scuttle ledger status"));
  process.exit(failures ? 1 : 0);
}

// players

interface Kid {
  bot: Bot;
  name: string;
  uuid: string;
}

async function join(name: string): Promise<Kid> {
  const bot = mineflayer.createBot({ host: "127.0.0.1", port: mcPort, username: name, auth: "offline" });
  await new Promise<void>((res, rej) => {
    bot.once("spawn", () => res());
    bot.once("error", rej);
    bot.once("kicked", (r) => rej(new Error(String(r))));
  });
  rcon(`gamemode creative ${name}`);
  return { bot, name, uuid: bot.player.uuid };
}

async function stand(k: Kid, x: number, z: number) {
  rcon(`tp ${k.name} ${x + 0.5} 100 ${z + 0.5}`);
  await sleep(500);
}

async function give(k: Kid, item: string) {
  rcon(`give ${k.name} minecraft:${item} 4`);
  await sleep(300);
}

async function hold(k: Kid, item: string) {
  const it = k.bot.inventory.items().find((i) => i.name === item);
  if (!it) throw new Error(`${k.name} has no ${item}`);
  await k.bot.equip(it, "hand");
}

// places `item` in the cell above the block under it, standing three blocks south
async function place(k: Kid, item: string, x: number, y: number, z: number) {
  await stand(k, x, z + 3);
  await give(k, item);
  await hold(k, item);
  const ref = k.bot.blockAt(new Vec3(x, y - 1, z));
  if (!ref) throw new Error("no reference block");
  await k.bot.placeBlock(ref, new Vec3(0, 1, 0));
  await sleep(250);
}

async function breakAt(k: Kid, x: number, y: number, z: number) {
  await stand(k, x, z + 3);
  const b = k.bot.blockAt(new Vec3(x, y, z));
  if (!b || b.name === "air") throw new Error(`nothing to break at ${x},${y},${z}`);
  await k.bot.dig(b, true);
  await sleep(250);
}

async function pour(k: Kid, x: number, z: number) {
  await stand(k, x, z + 3);
  await give(k, "water_bucket");
  await hold(k, "water_bucket");
  await k.bot.lookAt(new Vec3(x + 0.5, 99.95, z + 0.5), true);
  k.bot.activateItem();
  await sleep(500);
}

async function build() {
  const out = process.argv[3];
  say(rcon("scuttle ledger status"));
  const a = await join("Kid1");
  const b = await join("Kid2");
  rcon(`tp Kid1 ${O + 10} 101 ${O + 10}`);
  rcon(`tp Kid2 ${O + 12} 101 ${O + 10}`);
  await sleep(4000);
  for (const [cx, cz] of CHUNKS) {
    const s = fetchChunk(cx, cz);
    if (s.state === "ok" && (s.old || Object.keys(s.cells).length)) throw new Error(`chunk ${cx},${cz} isn't fresh; use another stretch`);
  }
  rcon(`fill ${O + -4} 99 ${O + -4} ${O + 35} 99 ${O + 35} minecraft:grass_block`);
  rcon(`fill ${O + -4} 100 ${O + -4} ${O + 35} 112 ${O + 35} minecraft:air`);
  await sleep(1500);
  const arena = fetchChunk(C0, C0);
  check("arena chunk is fresh ground", arena.state === "ok" && arena.old === false, JSON.stringify(arena.old));

  // single placement, a column of three
  for (let y = 100; y <= 102; y++) await place(a, "stone", (O + 2), y, (O + 2));
  let c = cellsOf(C0, C0);
  check("column of three recorded for Kid1", [100, 101, 102].every((y) => c[at((O + 2), y, (O + 2))] === a.uuid), JSON.stringify(c));

  // break
  await breakAt(a, (O + 2), 102, (O + 2));
  c = cellsOf(C0, C0);
  check("broken block leaves the ledger", c[at((O + 2), 102, (O + 2))] === undefined && c[at((O + 2), 101, (O + 2))] === a.uuid);

  // bucket, then another kid builds over it
  await pour(a, (O + 4), (O + 2));
  c = cellsOf(C0, C0);
  check("poured water recorded for Kid1", c[at((O + 4), 100, (O + 2))] === a.uuid, `water at cell: ${isAir((O + 4), 100, (O + 2)) ? "air" : "something"}`);
  await place(b, "cobblestone", (O + 4), 100, (O + 2));
  c = cellsOf(C0, C0);
  check("new owner wins when Kid2 builds into Kid1's water", c[at((O + 4), 100, (O + 2))] === b.uuid, JSON.stringify(c[at((O + 4), 100, (O + 2))]));

  // multi-block: door, bed, tall flower
  await place(a, "oak_door", (O + 6), 100, (O + 2));
  await place(a, "white_bed", (O + 8), 100, (O + 2));
  await place(a, "sunflower", (O + 10), 100, (O + 2));
  c = cellsOf(C0, C0);
  check("door has both halves", c[at((O + 6), 100, (O + 2))] === a.uuid && c[at((O + 6), 101, (O + 2))] === a.uuid);
  const bedCells = [[(O + 8), (O + 2)], [(O + 9), (O + 2)], [(O + 8), (O + 1)], [(O + 8), (O + 3)], [(O + 7), (O + 2)]].filter(([x, z]) => c[at(x, 100, z)] === a.uuid);
  check("bed has two cells", bedCells.length === 2, JSON.stringify(bedCells));
  check("sunflower has both halves", c[at((O + 10), 100, (O + 2))] === a.uuid && c[at((O + 10), 101, (O + 2))] === a.uuid);
  await breakAt(a, (O + 6), 100, (O + 2));
  c = cellsOf(C0, C0);
  check("breaking a door's bottom clears both halves", c[at((O + 6), 100, (O + 2))] === undefined && c[at((O + 6), 101, (O + 2))] === undefined);

  // piston across the chunk border at x=(O + 16)
  await place(a, "stone", (O + 15), 100, (O + 10));
  rcon(`setblock ${O + 14} 100 ${O + 10} minecraft:sticky_piston[facing=east]`);
  rcon(`setblock ${O + 14} 101 ${O + 10} minecraft:redstone_block`);
  await sleep(1500);
  let c40 = cellsOf(C0, C0);
  let c41 = cellsOf(C0 + 1, C0);
  check("piston push moves the entry into the next chunk", c41[at((O + 16), 100, (O + 10))] === a.uuid && c40[at((O + 15), 100, (O + 10))] === undefined, `${JSON.stringify(c40[at((O + 15), 100, (O + 10))])} ${JSON.stringify(c41[at((O + 16), 100, (O + 10))])}`);
  check("pushed block really is across the border", !isAir((O + 16), 100, (O + 10)));
  rcon(`setblock ${O + 14} 101 ${O + 10} minecraft:air`);
  await sleep(1500);
  c40 = cellsOf(C0, C0);
  c41 = cellsOf(C0 + 1, C0);
  check("sticky piston pull brings the entry back", c40[at((O + 15), 100, (O + 10))] === a.uuid && c41[at((O + 16), 100, (O + 10))] === undefined, `${JSON.stringify(c40[at((O + 15), 100, (O + 10))])} ${JSON.stringify(c41[at((O + 16), 100, (O + 10))])}`);
  check("pulled block really is back", !isAir((O + 15), 100, (O + 10)));

  // gravel falls when its support is broken
  await place(a, "stone", (O + 20), 100, (O + 20));
  await place(a, "gravel", (O + 20), 101, (O + 20));
  await breakAt(a, (O + 20), 100, (O + 20));
  await sleep(2000);
  c = cellsOf(C0 + 1, C0 + 1);
  check("gravel's owner follows it down", c[at((O + 20), 100, (O + 20))] === a.uuid && c[at((O + 20), 101, (O + 20))] === undefined, JSON.stringify([c[at((O + 20), 100, (O + 20))], c[at((O + 20), 101, (O + 20))]]));
  check("gravel really landed", !isAir((O + 20), 100, (O + 20)));

  // TNT clears what it destroys
  for (const x of [(O + 26), (O + 27), (O + 28)]) await place(a, "dirt", x, 100, (O + 28));
  rcon(`summon minecraft:tnt ${O + 27 + 0.5} 100.5 ${O + 27 + 0.5} {fuse:1}`);
  await sleep(2500);
  c = cellsOf(C0 + 1, C0 + 1);
  const left = [(O + 26), (O + 27), (O + 28)].filter((x) => c[at(x, 100, (O + 28))] !== undefined);
  const gone = [(O + 26), (O + 27), (O + 28)].filter((x) => isAir(x, 100, (O + 28)));
  check("TNT's destroyed blocks leave the ledger", left.every((x) => !gone.includes(x)) && gone.length > 0, `entries left ${left}, air at ${gone}`);

  // a charged respawn anchor blows up in the overworld: a block explosion
  await place(a, "dirt", O + 20, 100, O + 22);
  rcon(`setblock ${O + 21} 100 ${O + 22} minecraft:respawn_anchor[charges=1]`);
  await stand(b, O + 22, O + 25);
  const anchor = b.bot.blockAt(new Vec3(O + 21, 100, O + 22));
  if (anchor) await b.bot.activateBlock(anchor);
  await sleep(1500);
  c = cellsOf(C0 + 1, C0 + 1);
  check("respawn anchor blast clears the dirt it destroyed", isAir(O + 20, 100, O + 22) ? c[at(O + 20, 100, O + 22)] === undefined : true, `air=${isAir(O + 20, 100, O + 22)}`);
  say(`  (anchor blast ${isAir(O + 20, 100, O + 22) ? "destroyed" : "did not destroy"} the dirt)`);

  // fire eats wool
  await place(a, "white_wool", (O + 0), 100, (O + 28));
  rcon(`setblock ${O + 1} 100 ${O + 28} minecraft:fire`);
  for (let i = 0; i < 20 && !isAir((O + 0), 100, (O + 28)); i++) await sleep(2000);
  if (isAir((O + 0), 100, (O + 28))) {
    check("burnt wool leaves the ledger", cellsOf(C0, C0 + 1)[at((O + 0), 100, (O + 28))] === undefined);
  } else {
    say("SKIP wool did not burn in 40 s");
  }

  // nothing the ledger holds should be air
  let stale = 0;
  let total = 0;
  for (const [cx, cz] of CHUNKS) {
    for (const key of Object.keys(cellsOf(cx, cz))) {
      const [x, y, z] = key.split(",").map(Number);
      total++;
      if (isAir(x, y, z)) {
        stale++;
        say(`  stale entry at ${key}`);
      }
    }
  }
  check(`no stale entries (${total} entries)`, stale === 0);
  say(rcon("scuttle ledger status"));
  await snapshot(out);
  a.bot.quit();
  b.bot.quit();
  await sleep(500);
  say(failures ? `${failures} FAILED` : "all passed");
  process.exit(failures ? 1 : 0);
}

const [mode, file] = process.argv.slice(2);
if (!file || !["build", "verify"].includes(mode)) throw new Error("usage: kid_blocks.ts build|verify <snapshot.json>");
(mode === "build" ? build() : verify(file)).catch((e) => {
  say(`error ${e?.stack ?? e}`);
  process.exit(1);
});
