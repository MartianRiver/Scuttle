// The survival gaps from the family-world copy: dusk, a pillager's crossbow, coming back from a death and a bed that has no room.
// Facts are read from the server (item counts, deaths, positions, where the body respawned), never the tactic. The world's clock
// is set by hand (it runs advance_time false); each scenario leaves it at day and the world on Peaceful.
import { home } from "../../src/lib/home";
import { arena, C, leave, tidy } from "./arena";
import { sleep, type Ctx, type Pos, type Scenario } from "./lib";

const START = "0.5 68 -10";
const bed: Pos = home.bed[0];
const NATURAL = [[12, 4], [17, -3], [20, 5], [-14, 3]] as const;
const DIE_AT = "14.5 68 -14"; // on the home island, past the respawn spread of the world spawn
const WORLD_SPAWN = { x: 0, z: -10 };

async function untilTrue(f: () => Promise<boolean>, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (await f()) return true;
  return false;
}

async function reset(c: Ctx) {
  c.body.honourDusk = false;
  await c.body.send({ intent: "stop" });
  await c.world.run("difficulty peaceful");
  await c.world.run("gamerule keep_inventory false");
  await c.world.run("time set day");
  await sleep(1500);
  await c.world.run(`clear ${c.bot}`);
  await c.world.run(`tp ${c.bot} ${START}`);
  await sleep(2500);
}

async function grow(c: Ctx) {
  for (const [tx, tz] of NATURAL) {
    await c.world.run(`fill ${tx - 2} 70 ${tz - 2} ${tx + 2} 71 ${tz + 2} oak_leaves`);
    await c.world.run(`fill ${tx - 1} 72 ${tz - 1} ${tx + 1} 73 ${tz + 1} oak_leaves`);
    await c.world.run(`fill ${tx} 68 ${tz} ${tx} 72 ${tz} oak_log`);
  }
}

const bedBlocks = async (c: Ctx, on: boolean) => {
  await c.world.run(on ? `setblock ${bed.x} ${bed.y} ${bed.z} red_bed[facing=west,part=foot]` : `setblock ${bed.x} ${bed.y} ${bed.z} air`);
  await c.world.run(on ? `setblock ${bed.x - 1} ${bed.y} ${bed.z} red_bed[facing=west,part=head]` : `setblock ${bed.x - 1} ${bed.y} ${bed.z} air`);
};

// a body with no bed to come back to: break the bed, die once (the server drops the spawn), put the bed back
async function clearSpawn(c: Ctx) {
  await bedBlocks(c, false);
  await c.world.run(`tp ${c.bot} ${DIE_AT}`);
  await sleep(1000);
  await c.world.run(`kill ${c.bot}`);
  await sleep(3500);
  await bedBlocks(c, true);
  await c.world.run("kill @e[type=item]");
}

// a stopped job takes a moment to wind down, and until it has the body is busy
async function send(c: Ctx, intent: object) {
  let r = await c.body.send(intent);
  for (let i = 0; i < 8 && r.type === "rejected" && r.reason === "busy"; i++) {
    await sleep(1000);
    r = await c.body.send(intent);
  }
  return r;
}

async function posOf(c: Ctx): Promise<{ x: number; z: number }> {
  const [x, , z] = await c.world.pos(c.bot);
  return { x, z };
}

// ---- dusk ----

const dusk: Scenario = {
  name: "survive: dusk wakes the mind once, ends an open-ground job with words, and bedtime then takes the body to bed",
  timeoutMs: 240_000,
  async setup(c) {
    await reset(c);
    await grow(c);
    c.body.honourDusk = true;
  },
  async act(c) {
    const from = c.body.mark();
    const first = await c.body.send({ intent: "task", name: "get_wood" });
    c.check(first.type === "accepted", `get_wood accepted by day (${first.type} ${first.reason ?? ""} ${first.detail ?? ""})`);
    await sleep(6000);
    await c.world.run("time set 10500");
    const told = await c.body.waitEvent("dusk", from, 10_000);
    c.check(told !== null && /minute/.test(String(told.in)) && !/\d/.test(String(told.in)), `a dusk event with words (${JSON.stringify(told?.in)})`);
    const status = await c.body.send({ intent: "status" });
    c.check(/minute/.test(String(status.snapshot?.nightIn)), `status says time to night (${status.snapshot?.nightIn})`);
    const ended = await Promise.race([c.body.waitEvent("task_finished", from, 20_000), c.body.waitEvent("task_failed", from, 20_000)]);
    c.check(ended?.event === "task_finished", `the job ended finished, not failed (saw ${ended?.event} ${ended?.reason ?? ""})`);
    c.check(/night is coming/.test(String(ended?.detail)) && /through_night/.test(String(ended?.detail)), `its detail says why (${ended?.detail})`);
    await sleep(3000);
    c.check(c.body.events.slice(from).filter((e) => e.event === "dusk").length === 1, "dusk told once, not again");
    const refused = await c.body.send({ intent: "task", name: "get_wood" });
    c.check(refused.type === "rejected" && refused.reason === "night", `a new job is refused night (${refused.type} ${refused.reason})`);
  },
  async verify(c) {
    const from = c.body.mark();
    await c.world.run("time set 13000");
    c.check((await c.body.waitEvent("sleeping", from, 60_000)) !== null, "bedtime takes the idle body to bed once night comes");
  },
  async cleanup(c) {
    await c.world.run("time set day");
    await c.body.send({ intent: "stop" });
    await sleep(1500);
    await grow(c);
    await c.world.run(`tp ${c.bot} ${START}`);
    c.body.honourDusk = false;
  },
};

const through: Scenario = {
  name: "survive: through_night runs the job in the open",
  timeoutMs: 120_000,
  async setup(c) {
    await reset(c);
    await grow(c);
    c.body.honourDusk = true;
    await c.world.run("time set 10500");
    await sleep(1500);
  },
  async act(c) {
    const from = c.body.mark();
    const a = await send(c, { intent: "clear_trees", radius: 16 });
    c.check(a.type === "rejected" && a.reason === "night" && /through_night/.test(String(a.detail)), `clear_trees refused night with the way out (${a.reason} ${a.detail})`);
    const b = await send(c, { intent: "clear_trees", radius: 16, through_night: true });
    c.check(b.type === "accepted", `clear_trees with through_night is accepted (${b.type} ${b.reason ?? ""})`);
    await sleep(6000);
    const ended = c.body.events.slice(from).find((e) => e.event === "task_finished" || e.event === "task_failed");
    c.check(!ended || !/night is coming/.test(String(ended.detail)), `and the dusk does not end it (${ended?.event} ${ended?.reason ?? ""} ${ended?.detail ?? ""})`);
    await c.body.send({ intent: "stop" });
    await sleep(2000);
  },
  async verify() {},
  async cleanup(c) {
    await c.world.run("time set day");
    await c.body.send({ intent: "stop" });
    await sleep(2000);
    await grow(c);
    await c.world.run(`tp ${c.bot} ${START}`);
    c.body.honourDusk = false;
  },
};

// ---- a pillager ----

const pillager: Scenario = {
  name: "survive: a lone pillager with its crossbow is closed on and killed by an armed, healthy body",
  timeoutMs: 120_000,
  async setup(c) {
    await c.body.send({ intent: "stop" });
    await c.world.run("tp @e[type=pillager] 60 -500 60");
    await arena(c);
    await c.world.run(`give ${c.bot} stone_sword 1`);
    await sleep(1500);
  },
  async act(c) {
    await c.world.run(`summon minecraft:pillager ${C.x + 22} ${C.y} ${C.z} {PersistenceRequired:1b,Tags:["survprobe"],equipment:{mainhand:{id:"minecraft:crossbow",count:1}}}`);
    let lowest = 20;
    const gone = await untilTrue(async () => {
      lowest = Math.min(lowest, await c.world.health(c.bot));
      return !(await c.world.passes("execute if entity @e[tag=survprobe]"));
    }, 60_000);
    c.check(gone, `the pillager is dead within 60 s (health ${lowest} at lowest)`);
    c.check((await c.world.deaths(c.bot)) === 0, "the bot did not die");
    c.check(lowest >= 6, `health stayed at 6 or more (lowest ${lowest})`);
  },
  async verify() {},
  async cleanup(c) {
    await c.world.run("tp @e[tag=survprobe] 60 -500 60");
    await tidy(c);
  },
};

// ---- death ----

let took = 0;
const recover: Scenario = {
  name: "survive: with no bed it comes back at the world spawn, and go_to death then collect death bring the pack back",
  timeoutMs: 180_000,
  async setup(c) {
    await reset(c);
    await clearSpawn(c);
    await c.world.run(`clear ${c.bot}`);
    await c.world.run(`tp ${c.bot} ${START}`);
    await sleep(2000);
    await c.world.run(`give ${c.bot} iron_ingot 5`);
    await c.world.run(`give ${c.bot} oak_log 10`);
    await c.world.run(`give ${c.bot} stone_sword 1`);
    await c.world.trackDeaths(c.bot);
    await c.world.run(`tp ${c.bot} ${DIE_AT}`);
    await sleep(1500);
  },
  async act(c) {
    const from = c.body.mark();
    took = Date.now();
    await c.world.run(`kill ${c.bot}`);
    const died = await c.body.waitEvent("died", from, 8000);
    c.check(died !== null, "a died event");
    c.check(died?.respawn === "at the world spawn", `it says it came back at the world spawn (${died?.respawn})`);
    c.check(/five minutes/.test(String(died?.drops_last)), `it says how long the drops last (${died?.drops_last})`);
    c.check(/home/.test(String(died?.now)) && !/\d/.test(String(died?.now)), `it says where it is now in words (${died?.now})`);
    const p = await posOf(c);
    c.check(Math.hypot(p.x - WORLD_SPAWN.x, p.z - WORLD_SPAWN.z) < 14, `the server put it at the world spawn (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`);
    c.check((await c.world.count(c.bot, "oak_log")) === 0, "its pack is empty");
    await sleep(2500);
    const obs = await c.body.send({ intent: "observe" });
    const place = obs.observation?.places?.death ?? "";
    c.check(/more minutes/.test(place) && !/\d/.test(place), `observe lists the death place with the drops' time left (${place})`);
  },
  async verify(c) {
    const from = c.body.mark();
    const go = await c.body.send({ intent: "go_to", handle: "death" });
    c.check(go.type === "accepted", `go_to death accepted (${go.type} ${go.reason ?? ""})`);
    const arrived = await c.body.waitEvent("task_finished", from, 60_000);
    c.check(arrived !== null, "it walked to where it died");
    const f2 = c.body.mark();
    const col = await send(c, { intent: "collect", handle: "death" });
    c.check(col.type === "accepted", `collect death accepted (${col.type} ${col.reason ?? ""})`);
    const end = await Promise.race([c.body.waitEvent("task_finished", f2, 60_000), c.body.waitEvent("task_failed", f2, 60_000)]);
    c.check(end?.event === "task_finished", `collect death finished (${end?.event} ${end?.reason ?? ""} ${end?.detail ?? ""})`);
    c.check((await c.world.count(c.bot, "oak_log")) === 10, "the logs are back");
    c.check((await c.world.count(c.bot, "iron_ingot")) === 5, "the ingots are back");
    c.check((await c.world.count(c.bot, "stone_sword")) === 1, "the sword is back");
    c.check(!(await c.world.passes("execute if entity @e[type=item]")), "nothing is left lying there");
    c.check(Date.now() - took < 150_000, "all inside the drops' time");
  },
  async cleanup(c) {
    await c.world.run("kill @e[type=item]");
    await reset(c);
  },
};

const atBed: Scenario = {
  name: "survive: a body that has slept in its bed comes back at the bed; a broken bed sends it back to the world spawn",
  timeoutMs: 200_000,
  async setup(c) {
    await reset(c);
    await clearSpawn(c);
    await reset(c);
  },
  async act(c) {
    let from = c.body.mark();
    await c.world.run("time set 13000");
    c.check((await c.body.waitEvent("sleeping", from, 60_000)) !== null, "it slept");
    c.check((await c.world.run(`data get entity ${c.bot} respawn`)).includes(`${bed.x - 1}, ${bed.y}, ${bed.z}`), "the server has its respawn point at the bed");
    await c.world.run("time set day");
    await c.body.waitEvent("woke", from, 15_000);
    await sleep(1500);
    await c.world.run(`tp ${c.bot} ${DIE_AT}`);
    await sleep(1000);
    from = c.body.mark();
    await c.world.run(`kill ${c.bot}`);
    const died = await c.body.waitEvent("died", from, 8000);
    c.check(died?.respawn === "at its bed", `it says it came back at its bed (${died?.respawn})`);
    const p = await posOf(c);
    c.check(Math.hypot(p.x - bed.x, p.z - bed.z) < 4, `the server put it at the bed (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`);
  },
  async verify(c) {
    // break the bed: the next death is at the world spawn, and the spawn is gone
    await bedBlocks(c, false);
    await sleep(500);
    const from = c.body.mark();
    await c.world.run(`kill ${c.bot}`);
    const died = await c.body.waitEvent("died", from, 8000);
    c.check(died?.respawn === "at the world spawn", `a broken bed sends it to the world spawn (${died?.respawn})`);
    c.check((await c.world.run(`data get entity ${c.bot} respawn`)).includes("no elements"), "the server dropped the respawn point");
  },
  async cleanup(c) {
    await bedBlocks(c, true);
    await c.world.run("kill @e[type=item]");
    await reset(c);
  },
};

// a far walk back that cannot be done on foot says how far and which way
const farBack: Scenario = {
  name: "survive: a walk back to a death place across water ends stuck, in words, with how far and which way is left",
  timeoutMs: 200_000,
  async setup(c) {
    await reset(c);
    await clearSpawn(c);
    await arena(c);
    await c.world.run("time set day");
    await c.world.run(`tp ${c.bot} ${C.x} ${C.y} ${C.z}`);
    await sleep(1500);
  },
  async act(c) {
    const mark = c.body.mark();
    await c.world.run(`kill ${c.bot}`);
    c.check((await c.body.waitEvent("died", mark, 8000)) !== null, "died");
    await sleep(3000);
    const from = c.body.mark();
    c.check((await c.body.send({ intent: "go_to", handle: "death" })).type === "accepted", "go_to death accepted");
    const end = await Promise.race([c.body.waitEvent("task_finished", from, 120_000), c.body.waitEvent("task_failed", from, 120_000)]);
    c.check(end?.event === "task_failed" && end.reason === "stuck", `it ends stuck (${end?.event} ${end?.reason})`);
    const detail = String(end?.detail ?? "");
    c.check(/still (a|here|close|near|far)/.test(detail) && /(north|south|east|west)/.test(detail) && !/\d/.test(detail), `the detail says how far and which way (${detail})`);
  },
  async verify() {},
  async cleanup(c) {
    await c.body.send({ intent: "stop" });
    await c.world.run("kill @e[type=item]");
    await tidy(c);
  },
};

// ---- no room ----

const noRoom: Scenario = {
  name: "survive: a bed with no room says what is in the way and where there is ground",
  timeoutMs: 90_000,
  async setup(c) {
    await reset(c);
    await arena(c);
    await c.world.run("time set day");
    // a 1x1 stone island in a lake, with a grass patch six blocks to the north-east
    await c.world.run("fill 56 64 56 64 65 64 water");
    await c.world.run("fill 56 63 56 64 63 64 stone");
    await c.world.run("fill 56 66 56 64 70 64 air");
    await c.world.run("setblock 60 65 60 stone");
    await c.world.run("fill 64 65 55 67 65 57 grass_block");
    await c.world.run(`give ${c.bot} white_bed 1`);
    await c.world.run(`tp ${c.bot} 60.5 66 60.5`);
    await sleep(2000);
  },
  async act(c) {
    const from = c.body.mark();
    const r = await c.body.send({ intent: "place", item: "white_bed", where: "here" });
    c.check(r.type === "accepted", "place accepted");
    const end = await Promise.race([c.body.waitEvent("task_failed", from, 20_000), c.body.waitEvent("task_finished", from, 20_000)]);
    const detail = String(end?.detail ?? "");
    c.check(end?.event === "task_failed" && end.reason === "no_room", `no_room (${end?.event} ${end?.reason})`);
    c.check(/no free ground/.test(detail) && /north-east/.test(detail) && !/\d/.test(detail), `it says what is wrong and where there is ground (${detail})`);
  },
  async verify() {},
  async cleanup(c) {
    await c.body.send({ intent: "stop" });
    await c.world.run("fill 56 63 56 67 70 64 air");
    await c.world.run("kill @e[type=item]");
    await c.world.run(`spawnpoint ${c.bot} ${bed.x} ${bed.y} ${bed.z}`); // the suites after this one (death while idle) expect a bed to come back to
    await tidy(c);
  },
};

export default [dusk, through, pillager, recover, atBed, farBack, noRoom];
