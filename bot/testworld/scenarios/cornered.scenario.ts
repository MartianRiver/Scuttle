// A body that cannot run from a skeleton (a closed 1-wide corridor, the skeleton at the open end) must not
// stand there and be shot: it closes and fights. Same arena and facts as toolfight.scenario.ts.
import { arena, C, leave, onPlatform, tidy } from "./arena";
import { sleep, type Ctx, type Scenario } from "./lib";

const RUN_MS = 45_000;

const alive = (c: Ctx) => c.world.passes(`execute if entity @e[type=skeleton,x=${C.x},y=${C.y},z=${C.z},distance=..60]`);

interface Opts {
  pick?: string; // none: bare hands
  maxHealth: number;
  killed: boolean; // the skeleton is expected dead by the end
}

// walls, roof and both ends of a corridor along z 60, x 51 to 69
async function corridor(c: Ctx) {
  await c.world.run("fill 50 67 59 70 69 61 stone");
  await c.world.run("fill 51 67 60 69 68 60 air");
}

function scenario(name: string, o: Opts): Scenario {
  let lowest = 20;
  let goneAt: number | null = null;
  return {
    name,
    timeoutMs: 90_000,
    async setup(c) {
      await arena(c);
      if (o.pick) await c.world.run(`give ${c.bot} ${o.pick}`);
      await c.world.run(`attribute ${c.bot} minecraft:max_health base set ${o.maxHealth}`);
      await corridor(c);
      await c.world.run(`tp ${c.bot} 54 67 60`);
      await sleep(1500);
    },
    async act(c) {
      await c.world.run(`summon minecraft:skeleton 61 ${C.y} 60 {PersistenceRequired:1b}`);
      lowest = 20;
      goneAt = null;
      const start = Date.now();
      for (const end = start + RUN_MS; Date.now() < end; await sleep(500)) {
        lowest = Math.min(lowest, await c.world.health(c.bot));
        if (!(await alive(c))) {
          goneAt = (Date.now() - start) / 1000;
          break;
        }
      }
      process.stdout.write(`    [measure] ${name}: lowest ${lowest}, end ${await c.world.health(c.bot)}, skeleton gone at ${goneAt ?? "-"} s\n`);
    },
    async verify(c) {
      c.check((await c.world.deaths(c.bot)) === 0, "the bot did not die");
      c.check(await onPlatform(c), "the bot is still on the platform");
      if (o.killed) c.check(!(await alive(c)), "the skeleton was killed");
    },
    async cleanup(c) {
      await c.world.run(`clear ${c.bot}`);
      await c.world.run(`attribute ${c.bot} minecraft:max_health base set 20`);
      await tidy(c);
      await leave(c);
    },
  };
}

export default [
  scenario("cornered: a stone pickaxe at 14 health fights the skeleton at the dead end", { pick: "stone_pickaxe", maxHealth: 14, killed: true }),
  scenario("cornered: a stone pickaxe at 20 health fights the skeleton at the dead end", { pick: "stone_pickaxe", maxHealth: 20, killed: true }),
  scenario("cornered: bare hands at 20 health fight the skeleton at the dead end", { maxHealth: 20, killed: true }),
  scenario("cornered: bare hands at 14 health fight the skeleton at the dead end", { maxHealth: 14, killed: true }),
];
