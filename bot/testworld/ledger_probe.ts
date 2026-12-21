// The body's ledger reader against the live plugin, without a body: how long a kid's change takes to show, what a
// door's `warm` does, an unread chunk, and RCON connections per second. From bot/ with RCON_HOST, RCON_PORT and
// RCON_PASSWORD in the environment, BOT_ENV pointing at the slot's bot.env:
//   npx tsx testworld/ledger_probe.ts lag X Y Z     a kid swaps the block there; prints what the reader says as it goes
//   npx tsx testworld/ledger_probe.ts far X Y Z     a chunk far from the centre: unknown until the keeper has it
//   npx tsx testworld/ledger_probe.ts load SECONDS  the keeper alone, counting its connections
import { spawn } from "node:child_process";
import { Ledger } from "../src/lib/ledger";
import { sendRcon } from "../src/lib/rcon";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => process.stdout.write(`${((Date.now() - t0) / 1000).toFixed(2)}s ${s}\n`);
const t0 = Date.now();

let sent = 0;
const counted = (c: string) => {
  sent++;
  return sendRcon(c);
};

const [mode, a, b, c] = process.argv.slice(2);
const [x, y, z] = [Number(a), Number(b), Number(c)];
const centre = mode === "far" ? { x: 1100, y: 100, z: 1100 } : { x: x || 1108, y: 100, z: z || 1142 };
const ledger = new Ledger({ send: counted, world: () => "world", self: () => "a0500c66-17c5-330e-8518-1f0857fb7f7e", center: () => centre, warn: (m) => say(`WARN ${m}`) });

const owner = (p: { x: number; y: number; z: number }) => {
  const cell = ledger.cellAt(p);
  return cell.known ? `${cell.owner}${cell.old ? " (old)" : ""}` : "unknown";
};

async function lag() {
  const p = { x, y, z };
  ledger.start();
  await sleep(4000);
  say(`before: ${owner(p)}`);
  const kid = spawn("npx", ["tsx", "testworld/ledger_live.ts", "swap", a, b, c, "stone"], { stdio: ["ignore", "pipe", "inherit"] });
  let swapped = 0;
  kid.stdout.on("data", (d) => {
    if (String(d).includes("swapped")) {
      swapped = Date.now();
      say("kid placed the block");
    }
  });
  let seen = 0;
  let warmed = false;
  const end = Date.now() + 40_000;
  while (Date.now() < end && !seen) {
    await sleep(250);
    let o = owner(p);
    if (swapped && !warmed) {
      warmed = true;
      const need = ledger.needsWarm(p, 2000);
      say(`door asks: reader says ${o}, a read older than 2 s? ${need}`);
      const t = Date.now();
      await ledger.warm(p, 1500, 2000);
      o = owner(p);
      say(`after warm (${Date.now() - t} ms): ${o}`);
    }
    if (swapped && o === "player") seen = Date.now();
    if (swapped && !seen) say(`reader: ${o}, needsWarm(2 s) ${ledger.needsWarm(p, 2000)}, needsWarm(ttl) ${ledger.needsWarm(p)}`);
  }
  say(seen ? `the keeper showed it ${((seen - swapped) / 1000).toFixed(1)} s after the kid placed it` : "never showed it");
  ledger.stop();
}

async function far() {
  const p = { x, y, z };
  say(`first look: ${owner(p)}`);
  const asked = Date.now();
  if (!process.env.NOWARM) {
    const t = Date.now();
    await ledger.warm(p);
    say(`after warm (${Date.now() - t} ms): ${owner(p)}`);
  }
  ledger.start();
  while (Date.now() - asked < 20_000 && owner(p) === "unknown") await sleep(250);
  say(`keeper: ${owner(p)} ${Date.now() - asked} ms after the first look`);
  ledger.stop();
}

async function load() {
  const secs = Number(a);
  ledger.start();
  let last = 0;
  for (let i = 0; i < secs; i++) {
    await sleep(1000);
    say(`connections this second ${sent - last}`);
    last = sent;
  }
  say(`total ${sent} connections in ${secs} s`);
  ledger.stop();
}

({ lag, far, load } as Record<string, () => Promise<void>>)[mode]?.()
  .then(() => process.exit(0))
  .catch((e) => {
    say(`error ${e}`);
    process.exit(1);
  });
