// Two kid players for the body-plus-plugin ledger run on a slot (SCUTTLE_SLOT picks it). From bot/:
//   npx tsx testworld/ledger_live.ts scene             Kid1 stone, Kid2 a plank house, round the arena at 1100
//   npx tsx testworld/ledger_live.ts break X Y Z       Kid1 breaks the block there
//   npx tsx testworld/ledger_live.ts put X Y Z item    Kid1 puts `item` in that cell
//   npx tsx testworld/ledger_live.ts swap X Y Z item   Kid1 breaks the block there and puts `item` in its place
// The arena (stone floor to y99, a build-allowed region) is set up by hand over RCON.
import { execFileSync } from "node:child_process";
import path from "node:path";
import mineflayer, { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import { mcPort } from "./slot";

const say = (s: string) => process.stdout.write(s + "\n");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rcon = (cmd: string): string => execFileSync("python3", [path.join(__dirname, "rcon.py"), cmd]).toString().trim();

interface Kid {
  bot: Bot;
  name: string;
}

async function join(name: string): Promise<Kid> {
  const bot = mineflayer.createBot({ host: "127.0.0.1", port: mcPort, username: name, auth: "offline" });
  await new Promise<void>((res, rej) => {
    bot.once("spawn", () => res());
    bot.once("error", rej);
    bot.once("kicked", (r) => rej(new Error(String(r))));
  });
  rcon(`gamemode creative ${name}`);
  return { bot, name };
}

async function stand(k: Kid, x: number, z: number) {
  rcon(`tp ${k.name} ${x + 0.5} 100 ${z + 0.5}`);
  await sleep(400);
}

async function put(k: Kid, item: string, x: number, y: number, z: number) {
  await stand(k, x, z + 3);
  rcon(`give ${k.name} minecraft:${item} 4`);
  await sleep(250);
  const it = k.bot.inventory.items().find((i) => i.name === item);
  if (!it) throw new Error(`${k.name} has no ${item}`);
  await k.bot.equip(it, "hand");
  const ref = k.bot.blockAt(new Vec3(x, y - 1, z));
  if (!ref) throw new Error("no reference block");
  await k.bot.placeBlock(ref, new Vec3(0, 1, 0));
  await sleep(200);
}

async function breakAt(k: Kid, x: number, y: number, z: number) {
  await stand(k, x, z + 3);
  const b = k.bot.blockAt(new Vec3(x, y, z));
  if (!b || b.name === "air") throw new Error(`nothing to break at ${x},${y},${z}`);
  await k.bot.dig(b, true);
  await sleep(200);
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const kid1 = await join("Kid1");
  say(`Kid1 ${kid1.bot.player.uuid}`);
  if (mode === "scene") {
    const kid2 = await join("Kid2");
    say(`Kid2 ${kid2.bot.player.uuid}`);
    // Kid1: a two-by-two wall of stone at the west end of the natural row at z 1112
    for (const x of [1110, 1111]) for (const y of [100, 101]) await put(kid1, "stone", x, y, 1112);
    // Kid2: a plank house ring, two high
    for (const [x, z] of [[1120, 1120], [1121, 1120], [1122, 1120], [1122, 1121], [1122, 1122], [1121, 1122], [1120, 1122], [1120, 1121]])
      for (const y of [100, 101]) await put(kid2, "oak_planks", x, y, z);
    kid2.bot.quit();
  } else if (mode === "break") {
    const [x, y, z] = rest.map(Number);
    await breakAt(kid1, x, y, z);
  } else if (mode === "swap") {
    const [x, y, z] = rest.slice(0, 3).map(Number);
    await breakAt(kid1, x, y, z);
    await put(kid1, rest[3], x, y, z);
    say(`swapped at ${new Date().toISOString().slice(11, 19)}`);
  } else if (mode === "put") {
    const [x, y, z] = rest.slice(0, 3).map(Number);
    await put(kid1, rest[3], x, y, z);
  } else throw new Error("scene | break X Y Z | put X Y Z item | swap X Y Z item");
  await sleep(500);
  kid1.bot.quit();
  await sleep(500);
  process.exit(0);
}

main().catch((e) => {
  say(`error ${e?.stack ?? e}`);
  process.exit(1);
});
