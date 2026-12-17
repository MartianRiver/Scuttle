// Fight or run with only a pickaxe in the pack (stance.ts toolVerdict): a lone weak mob is fought, a creeper
// or a crowd is run from. Facts from the server, as in fight.scenario.ts. Prints the numbers a tuning needs.
import { arena, C, leave, onPlatform, rel, tidy } from "./arena";
import { sleep, type Ctx, type Scenario } from "./lib";

const RUN_MS = 35_000;

const alive = (c: Ctx, type: string) => c.world.passes(`execute if entity @e[type=${type},x=${C.x},y=${C.y},z=${C.z},distance=..60]`);

interface Opts {
  mobs: Array<[string, number, number]>;
  pick?: string;
  give?: string[]; // more than the pickaxe
  maxHealth?: number; // the bot's max health for the run, to start it hurt
  minHealth: number;
  killed?: string[];
  spared?: string[];
  corridor?: boolean; // a closed 1-wide corridor along x, the bot at its west end
}

// walls, roof and both ends of a corridor along z 60, x 50 to 70, the floor is the arena's grass
async function corridor(c: Ctx) {
  const w = c.world;
  await w.run("fill 50 67 59 70 69 61 stone");
  await w.run("fill 51 67 60 69 68 60 air");
}

function scenario(name: string, o: Opts): Scenario {
  let lowest = 20;
  let killedAt: number | null = null;
  return {
    name,
    timeoutMs: 90_000,
    view: rel(-12, 0),
    async setup(c) {
      await arena(c);
      await c.world.run(`give ${c.bot} ${o.pick ?? "stone_pickaxe"}`);
      for (const item of o.give ?? []) await c.world.run(`give ${c.bot} ${item}`);
      if (o.maxHealth) await c.world.run(`attribute ${c.bot} minecraft:max_health base set ${o.maxHealth}`);
      if (o.corridor) {
        await corridor(c);
        await c.world.run(`tp ${c.bot} 54 67 60`);
      }
      await sleep(1500);
    },
    async act(c) {
      for (const [type, dx, dz] of o.mobs) {
        const p = o.corridor ? { x: 54 + dx, y: C.y, z: 60 } : rel(dx, dz);
        await c.world.run(`summon minecraft:${type} ${p.x} ${p.y} ${p.z} {PersistenceRequired:1b,IsBaby:0b}`);
      }
      lowest = 20;
      killedAt = null;
      const start = Date.now();
      const type = o.mobs[0][0];
      for (const end = start + RUN_MS; Date.now() < end; await sleep(500)) {
        lowest = Math.min(lowest, await c.world.health(c.bot));
        if (killedAt === null && !(await alive(c, type))) {
          killedAt = (Date.now() - start) / 1000;
          break;
        }
      }
      const end = await c.world.health(c.bot);
      process.stdout.write(`    [measure] ${name}: lowest ${lowest}, end ${end}, mobs gone at ${killedAt ?? "-"} s\n`);
    },
    async verify(c) {
      c.check((await c.world.deaths(c.bot)) === 0, "the bot did not die");
      c.check(await onPlatform(c), "the bot is still on the platform");
      c.check(lowest >= o.minHealth, `health stayed at ${o.minHealth} or more (lowest ${lowest})`);
      for (const t of o.killed ?? []) c.check(!(await alive(c, t)), `no ${t} left`);
      for (const t of o.spared ?? []) c.check(await alive(c, t), `the ${t} was left alone`);
    },
    async cleanup(c) {
      await c.world.run(`clear ${c.bot}`);
      await c.world.run(`attribute ${c.bot} minecraft:max_health base set 20`);
      if (o.corridor) await tidy(c);
      else await leave(c);
    },
  };
}

export default [
  scenario("pickaxe: one zombie is fought and killed", { mobs: [["zombie", 6, 0]], minHealth: 6, killed: ["zombie"] }),
  scenario("pickaxe: one silverfish is fought and killed", { mobs: [["silverfish", 5, 0]], minHealth: 10, killed: ["silverfish"] }),
  scenario("pickaxe: a creeper is run from", { mobs: [["creeper", 7, 0]], minHealth: 12, spared: ["creeper"] }),
  scenario("pickaxe: three zombies are run from", { mobs: [["zombie", 6, 0], ["zombie", -6, 3], ["zombie", 0, 7]], minHealth: 8, spared: ["zombie"] }),
  scenario("pickaxe: too hurt for the fight, a zombie is run from", { mobs: [["zombie", 6, 0]], maxHealth: 14, minHealth: 8, spared: ["zombie"] }),
  scenario("pickaxe and sword: the sword does the work", { mobs: [["zombie", 6, 0]], give: ["iron_sword"], minHealth: 12, killed: ["zombie"] }),
  scenario("pickaxe: a lone skeleton in the open is fought", { mobs: [["skeleton", 7, 0]], minHealth: 8, killed: ["skeleton"] }),
  scenario("pickaxe: a lone skeleton in a 1-wide corridor is fought", { mobs: [["skeleton", 7, 0]], minHealth: 8, killed: ["skeleton"], corridor: true }),
  scenario("iron pickaxe: a lone skeleton in a 1-wide corridor is fought", { mobs: [["skeleton", 7, 0]], pick: "iron_pickaxe", minHealth: 8, killed: ["skeleton"], corridor: true }),
  scenario("pickaxe: too hurt for a skeleton in the open, it is run from", { mobs: [["skeleton", 7, 0]], maxHealth: 14, minHealth: 4, spared: ["skeleton"] }),
];
