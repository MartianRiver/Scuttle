// Smelt and cook anything, the generic `use` (hoe, seeds, bone meal, feeding), and hunting with the ownership rule, on the place
// scenarios' platform (same checkpoint, same site region). Furnaces are set down in the field (no base furnace within 16
// blocks), so what is checked is the body setting one down, cooking, and taking it back. Animals are summoned with no AI so
// they stay put; a crop is read from the world and aged with the random tick rate only after the body has planted it.
// Smelting takes 10 s an item, so the runs here are 8 items (about 95 s each).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { botName } from "../slot";
import { restartBot, sleep, type Ctx, type Pos, type Scenario } from "./lib";
import { checkpoint, finished, observe, run, S, said, startsBare, tidy } from "./place.scenario";

const JOURNAL = path.join(process.cwd(), ".auth-cache", `journal-${botName}.jsonl`);
const at = (dx: number, dy: number, dz: number): Pos => ({ x: S.x + dx, y: S.y + dy, z: S.z + dz });
const xyz = (p: Pos) => `${p.x} ${p.y} ${p.z}`;
const RATE = "random_tick_speed";

const journalHas = (item: string): boolean => existsSync(JOURNAL) && readFileSync(JOURNAL, "utf8").split("\n").some((l) => l.includes(`"after":"${item}"`) && l.includes('"own":true'));

async function clean(c: Ctx, restart = false): Promise<void> {
  const near = `x=${S.x},y=${S.y},z=${S.z},distance=..40`;
  for (const t of ["sheep", "cow", "wolf", "horse", "item", "leash_knot"]) await c.world.run(`kill @e[type=${t},${near}]`);
  await c.world.run(`gamerule ${RATE} 3`);
  await c.world.run(`fill ${S.x - 20} ${S.y - 1} ${S.z - 20} ${S.x + 20} ${S.y - 1} ${S.z + 20} grass_block`);
  await tidy(c, restart);
}

async function mobAt(c: Ctx, type: string, p: Pos, nbt = ""): Promise<void> {
  await c.world.run(`summon ${type} ${p.x + 0.5} ${p.y} ${p.z + 0.5} {NoAI:1b${nbt}}`);
}

async function ring(c: Ctx, centre: Pos, r: number, block = "oak_fence"): Promise<void> {
  await c.world.run(`fill ${centre.x - r} ${centre.y} ${centre.z - r} ${centre.x + r} ${centre.y} ${centre.z + r} ${block}`);
  await c.world.run(`fill ${centre.x - r + 1} ${centre.y} ${centre.z - r + 1} ${centre.x + r - 1} ${centre.y} ${centre.z + r - 1} air`);
}

const mobs = async (c: Ctx, what: string) => (await observe(c)).near.filter((m) => m.what === what);
const furnacesAround = (c: Ctx) => c.world.countBlocks(at(-3, 0, -3), at(3, 1, 3), "furnace");

// ---- smelt ----

const cookBeef: Scenario = {
  name: "hands2: eight raw beef on coal in a furnace set down in the field, cooked, the furnace taken back",
  timeoutMs: 240_000,
  setup: (c) => checkpoint(c, ["beef 8", "coal 3", "furnace 1", "stone_pickaxe 1"]),
  async act(c) {
    await startsBare(c, { beef: 8, coal: 3, furnace: 1 });
    const r = await run(c, { intent: "smelt", item: "beef" }, 180_000);
    c.check(finished(r.end), `smelt ends finished (${r.reply}, ${said(r.end)})`);
    const got = r.end?.got as Record<string, number> | undefined;
    c.check((got?.cooked_beef ?? 0) === 8, `got says eight cooked beef (${JSON.stringify(got)})`);
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "cooked_beef")) === 8, "eight cooked beef in the pack");
    c.check((await c.world.count(c.bot, "beef")) === 0, "no raw beef left");
    c.check((await c.world.count(c.bot, "coal")) === 2, "one coal burnt (eight items to a coal), two left");
    c.check((await c.world.count(c.bot, "furnace")) === 1 && (await furnacesAround(c)) === 0, "the furnace is back in the pack and none stands in the field");
  },
  cleanup: (c) => clean(c),
};

const smeltWood: Scenario = {
  name: "hands2: cobblestone smelts to stone on planks as fuel, and a fuel it names is the one used",
  timeoutMs: 240_000,
  setup: (c) => checkpoint(c, ["cobblestone 8", "oak_planks 12", "coal 5", "furnace 1", "stone_pickaxe 1"]),
  async act(c) {
    await startsBare(c, { cobblestone: 8, oak_planks: 12, coal: 5, furnace: 1 });
    const r = await run(c, { intent: "smelt", item: "cobblestone", fuel: "oak_planks" }, 180_000);
    c.check(finished(r.end), `smelt ends finished (${r.reply}, ${said(r.end)})`);
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "stone")) === 8, "eight stone in the pack");
    c.check((await c.world.count(c.bot, "coal")) === 5, "the coal is untouched: the planks were the fuel");
    const planks = await c.world.count(c.bot, "oak_planks");
    c.check(planks <= 6 && planks >= 5, `six planks burnt for eight items, the rest back (${planks} left)`);
    c.check((await c.world.count(c.bot, "furnace")) === 1 && (await furnacesAround(c)) === 0, "the furnace is back in the pack");
  },
  cleanup: (c) => clean(c),
};

const smeltRefusals: Scenario = {
  name: "hands2: smelt says no in words: nothing held, no recipe, its own gear, no fuel, a fuel it will not burn",
  timeoutMs: 120_000,
  setup: (c) => checkpoint(c, ["iron_pickaxe 1", "diamond 2", "sand 4", "stick 8"]),
  async act(c) {
    const none = await run(c, { intent: "smelt", item: "beef" });
    c.check(none.end?.reason === "none_held", `nothing held: none_held (${said(none.end)})`);
    const dia = await run(c, { intent: "smelt", item: "diamond" });
    c.check(dia.end?.reason === "no_recipe", `a diamond: no_recipe (${said(dia.end)})`);
    await c.world.run(`give ${c.bot} cooked_beef 1`);
    const made = await run(c, { intent: "smelt", item: "cooked_beef" });
    c.check(made.end?.reason === "no_recipe" && /beef/.test(String(made.end?.detail)), `what a furnace makes says what to give (${said(made.end)})`);
    const gear = await run(c, { intent: "smelt", item: "iron_pickaxe" });
    c.check(gear.end?.reason === "refused", `its own pickaxe: refused (${said(gear.end)})`);
    const fuel = await run(c, { intent: "smelt", item: "sand" });
    c.check(fuel.end?.reason === "no_fuel", `sand with no fuel: no_fuel (${said(fuel.end)})`);
    const sticks = await run(c, { intent: "smelt", item: "sand", fuel: "stick" });
    c.check(sticks.end?.reason === "refused", `sticks are not burnt: refused (${said(sticks.end)})`);
    const unknown = await run(c, { intent: "smelt", item: "not_an_item" });
    c.check(unknown.reply === "rejected unknown_item", `an unknown item is rejected (${unknown.reply})`);
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "iron_pickaxe")) === 1 && (await c.world.count(c.bot, "sand")) === 4, "nothing was used up");
  },
  cleanup: (c) => clean(c),
};

const stopSmelt: Scenario = {
  name: "hands2: stop in the middle of a smelt ends it stopped with the window closed, the body free to act",
  timeoutMs: 180_000,
  setup: (c) => checkpoint(c, ["beef 8", "coal 2", "furnace 1", "stone_pickaxe 1", "crafting_table 1"]),
  async act(c) {
    const from = c.body.mark();
    const r = await c.body.send({ intent: "smelt", item: "beef" });
    c.check(r.type === "accepted", `smelt accepted (${r.type})`);
    await sleep(12_000);
    await c.body.send({ intent: "stop" });
    let end;
    for (const until = Date.now() + 15_000; !end && Date.now() < until; await sleep(200)) end = c.body.events.slice(from).find((e) => e.taskId === r.taskId && ["task_finished", "task_failed", "task_stopped"].includes(e.event));
    c.check(end?.event === "task_stopped", `ended stopped (${said(end ?? null)})`);
    let after = await run(c, { intent: "place", item: "crafting_table" });
    // the body is busy for a moment while it winds the stopped run down
    for (let i = 0; i < 20 && after.reply === "rejected busy"; i++) {
      await sleep(500);
      after = await run(c, { intent: "place", item: "crafting_table" });
    }
    c.check(finished(after.end), `and the hands work again, so no window is left open (${after.reply} ${said(after.end)})`);
  },
  async verify(c) {
    const beefLeft = (await c.world.count(c.bot, "beef")) + (await c.world.count(c.bot, "cooked_beef"));
    c.check((await furnacesAround(c)) > 0, "the furnace it set down stands where it was, as a stopped run leaves it");
    c.check(beefLeft < 8, `the beef went into the furnace (${beefLeft} left in the pack)`);
  },
  cleanup: async (c) => {
    await c.world.run(`fill ${S.x - 3} ${S.y} ${S.z - 3} ${S.x + 3} ${S.y + 1} ${S.z + 3} air`);
    await clean(c);
  },
};

// ---- use ----

const farm: Scenario = {
  name: "hands2: a hoe makes farmland ahead, seeds go in, bone meal grows it and the wheat comes up; the journal has both as its own",
  timeoutMs: 180_000,
  setup: (c) => checkpoint(c, ["wooden_hoe 1", "wheat_seeds 4", "bone_meal 2"]),
  async act(c) {
    await startsBare(c, { wooden_hoe: 1, wheat_seeds: 4, bone_meal: 2 });
    const seeds = await run(c, { intent: "use", where: "ahead", item: "wheat_seeds" });
    c.check(seeds.end?.reason === "not_allowed", `seeds on grass: not_allowed (${said(seeds.end)})`);
    const till = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" });
    c.check(finished(till.end), `the hoe ends finished (${said(till.end)})`);
    c.check(await c.world.blockIs(at(1, -1, 0), "farmland"), "the ground ahead is farmland");
    const again = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" });
    c.check(again.end?.reason === "not_allowed", `the hoe on farmland again: not_allowed (${said(again.end)})`);
    const plant = await run(c, { intent: "use", where: "ahead", item: "wheat_seeds" });
    c.check(finished(plant.end), `the seeds end finished (${said(plant.end)})`);
    c.check(await c.world.blockIs(at(1, 0, 0), "wheat"), "wheat stands on the farmland");
    const twice = await run(c, { intent: "use", where: "ahead", item: "wheat_seeds" });
    c.check(twice.end?.event === "task_failed", `planting over a crop is refused (${said(twice.end)})`);
    const bone = await run(c, { intent: "use", where: "ahead", item: "bone_meal" });
    c.check(finished(bone.end), `bone meal on its own wheat ends finished (${said(bone.end)})`);
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "wheat_seeds")) === 3, "one seed went in");
    c.check((await c.world.count(c.bot, "bone_meal")) === 1, "one bone meal was used");
    c.check(await c.world.blockIs(at(1, 0, 0), "wheat") && !(await c.world.blockIs(at(1, 0, 0), "wheat[age=0]")), "the bone meal moved the wheat on from age 0");
    c.check(journalHas("farmland") && journalHas("wheat"), "the journal has the farmland and the wheat as its own");
    await c.world.run(`gamerule ${RATE} 3000`);
    let grown = false;
    for (const until = Date.now() + 45_000; !grown && Date.now() < until; await sleep(1000)) grown = await c.world.blockIs(at(1, 0, 0), "wheat[age=7]");
    await c.world.run(`gamerule ${RATE} 3`);
    c.check(grown, "the wheat grows to full (random ticks raised only after it was planted)");
  },
  cleanup: (c) => clean(c),
};

const farmAfterRestart: Scenario = {
  name: "hands2: after a restart the farmland it made is still its own, so seeds go in; a player's farmland and wheat are not",
  timeoutMs: 240_000,
  setup: (c) => checkpoint(c, ["wooden_hoe 1", "wheat_seeds 3", "bone_meal 1"]),
  async act(c) {
    const till = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" });
    c.check(finished(till.end), `till: ${said(till.end)}`);
    await restartBot(c);
    await sleep(3000);
    const plant = await run(c, { intent: "use", where: "ahead", item: "wheat_seeds" });
    c.check(finished(plant.end), `after the restart the seeds still go in its farmland (${said(plant.end)})`);
    // a player's farm: farmland and a crop with no journal entry, three cells to the south
    await c.world.run(`fill ${S.x + 1} ${S.y - 1} ${S.z + 4} ${S.x + 2} ${S.y - 1} ${S.z + 4} farmland`);
    await c.world.run(`setblock ${xyz(at(2, 0, 4))} wheat[age=2]`);
    await c.world.run(`tp ${c.bot} ${S.x + 0.5} ${S.y} ${S.z + 4.5} 270 0`);
    await sleep(2500);
    const seeds = await run(c, { intent: "use", where: "ahead", item: "wheat_seeds" });
    c.check(seeds.end?.reason === "refused" && /player/.test(String(seeds.end?.detail)), `seeds in a player's farmland: refused (${said(seeds.end)})`);
    await c.world.run(`tp ${c.bot} ${S.x + 1.5} ${S.y} ${S.z + 4.5} 270 0`);
    await sleep(2500);
    const theirs = await run(c, { intent: "use", where: "ahead", item: "bone_meal" });
    c.check(theirs.end?.reason === "refused" && /player/.test(String(theirs.end?.detail)), `bone meal on a player's wheat: refused (${said(theirs.end)})`);
  },
  async verify(c) {
    c.check(await c.world.blockIs(at(1, 0, 0), "wheat"), "its own crop stands");
    c.check((await c.world.count(c.bot, "wheat_seeds")) === 2 && (await c.world.count(c.bot, "bone_meal")) === 1, "only the one seed was used, and the bone meal not at all");
    c.check(await c.world.blockIs(at(2, 0, 4), "wheat[age=2]"), "the player's wheat is untouched");
  },
  cleanup: (c) => clean(c),
};

const tillRefused: Scenario = {
  name: "hands2: a hoe is refused under a build and in a fenced pen, and no bucket, fire or spawn egg is ever used",
  timeoutMs: 150_000,
  setup: (c) => checkpoint(c, ["wooden_hoe 1", "lava_bucket 1", "flint_and_steel 1", "cow_spawn_egg 1", "tnt 1"]),
  async act(c) {
    for (const item of ["lava_bucket", "flint_and_steel", "cow_spawn_egg", "tnt"]) {
      const r = await run(c, { intent: "use", where: "ahead", item });
      c.check(r.end?.reason === "not_allowed", `${item}: not_allowed (${said(r.end)})`);
    }
    // a roof over the ground ahead, four blocks up
    await c.world.run(`fill ${S.x} ${S.y + 4} ${S.z - 1} ${S.x + 3} ${S.y + 4} ${S.z + 1} oak_planks`);
    await sleep(800);
    const roof = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" });
    c.check(roof.end?.reason === "refused", `under a build: refused (${said(roof.end)})`);
    await c.world.run(`fill ${S.x} ${S.y + 4} ${S.z - 1} ${S.x + 3} ${S.y + 4} ${S.z + 1} air`);
    // a kid-style pen: fence five blocks out on every side of the ground ahead, the body inside it
    await ring(c, at(1, 0, 0), 5);
    await sleep(800);
    const pen = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" });
    c.check(pen.end?.reason === "refused" && /player/.test(String(pen.end?.detail)), `in a fenced field: refused (${said(pen.end)})`);
    await c.world.run(`fill ${S.x - 6} ${S.y} ${S.z - 6} ${S.x + 8} ${S.y} ${S.z + 6} air`);
    await c.world.run(`setblock ${xyz(at(1, 0, 0))} short_grass`);
    await sleep(800);
    const free = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" });
    c.check(finished(free.end), `with the fence gone the same ground is tilled, the grass over it cut first (${said(free.end)})`);
    c.check(await c.world.blockIs(at(1, 0, 0), "air"), "and no grass is left standing on the farmland");
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "lava_bucket")) === 1 && (await c.world.count(c.bot, "flint_and_steel")) === 1 && (await c.world.count(c.bot, "tnt")) === 1, "nothing was used up");
    c.check(await c.world.blockIs(at(1, -1, 0), "farmland"), "only the last try changed the ground");
  },
  cleanup: async (c) => {
    await c.world.run(`fill ${S.x} ${S.y + 4} ${S.z - 1} ${S.x + 3} ${S.y + 4} ${S.z + 1} air`);
    await clean(c);
  },
};

const feed: Scenario = {
  name: "hands2: feed a cow wheat (it goes in love); refuses the wrong food, a named cow and a cow in a pen",
  timeoutMs: 150_000,
  async setup(c) {
    await checkpoint(c, ["wheat 3", "carrot 1"]);
    await mobAt(c, "cow", at(3, 0, 0));
    await sleep(2500);
  },
  async act(c) {
    await startsBare(c, { wheat: 3, carrot: 1 });
    const [cow] = await mobs(c, "cow");
    c.check(Boolean(cow), "a cow in view");
    if (!cow) return;
    const wrong = await run(c, { intent: "use", handle: cow.h, item: "carrot" });
    c.check(wrong.end?.reason === "not_allowed", `a carrot for a cow: not_allowed (${said(wrong.end)})`);
    const fed = await run(c, { intent: "use", handle: cow.h, item: "wheat" }, 90_000);
    c.check(finished(fed.end), `wheat ends finished (${said(fed.end)})`);
    c.check((await c.world.count(c.bot, "wheat")) === 2, "one wheat went");
    c.check(/: [1-9]\d*\s*$/.test(await c.world.run(`data get entity @e[type=cow,x=${S.x},y=${S.y},z=${S.z},distance=..40,limit=1] InLove`)), "the cow is in love");
    await c.world.run(`kill @e[type=cow,x=${S.x},y=${S.y},z=${S.z},distance=..40]`);
    await mobAt(c, "cow", at(3, 0, -2), `,CustomName:'"Bessie"'`);
    await sleep(2500);
    const [named] = await mobs(c, "cow");
    const no = named ? await run(c, { intent: "use", handle: named.h, item: "wheat" }) : null;
    c.check(no?.end?.reason === "refused" && /name tag/.test(String(no?.end?.detail)), `a named cow: refused (${said(no?.end ?? null)})`);
    await c.world.run(`kill @e[type=cow,x=${S.x},y=${S.y},z=${S.z},distance=..40]`);
    await mobAt(c, "cow", at(4, 0, 2));
    await ring(c, at(4, 0, 2), 2);
    await sleep(2500);
    const [penned] = await mobs(c, "cow");
    const pen = penned ? await run(c, { intent: "use", handle: penned.h, item: "wheat" }) : null;
    c.check(pen?.end?.reason === "refused" && /pen/.test(String(pen?.end?.detail)), `a cow in a fence pen: refused (${said(pen?.end ?? null)})`);
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "wheat")) === 2, "no wheat spent on the refused ones");
  },
  cleanup: (c) => clean(c),
};

// ---- hunt ----

const huntCow: Scenario = {
  name: "hands2: hunt a cow with a sword, pick up its drops; a calf, a named cow, a cow in a pen and a wolf are refused",
  timeoutMs: 240_000,
  async setup(c) {
    await checkpoint(c, ["stone_sword 1"]);
    await mobAt(c, "cow", at(4, 0, 0));
    await mobAt(c, "cow", at(3, 0, -4), ",Age:-24000");
    await mobAt(c, "cow", at(7, 0, -3), `,CustomName:'"Bessie"'`);
    await mobAt(c, "cow", at(7, 0, 4));
    await ring(c, at(7, 0, 4), 2);
    await mobAt(c, "wolf", at(2, 0, 5));
    await sleep(3000);
  },
  async act(c) {
    await startsBare(c, { stone_sword: 1 });
    const o = await observe(c);
    const cows = o.near.filter((m) => m.what === "cow");
    const wolf = o.near.find((m) => m.what === "wolf");
    c.check(cows.length === 4 && Boolean(wolf), `four cows and a wolf in view (${o.near.map((m) => m.what).join(", ")})`);
    // which is which: the pen and the name are read back from the server by distance order is unreliable, so try each and read the words
    const words: string[] = [];
    let hunted = 0;
    for (const m of cows) {
      const r = await run(c, { intent: "hunt", handle: m.h }, 90_000);
      words.push(said(r.end));
      if (finished(r.end)) hunted++;
    }
    c.check(hunted === 1, `exactly one cow was hunted (${words.join(" | ")})`);
    c.check(words.some((w) => /lamb|calf|young/.test(w)), "the calf is refused in words");
    c.check(words.some((w) => /name tag/.test(w)), "the named cow is refused in words");
    c.check(words.some((w) => /pen/.test(w)), "the penned cow is refused in words");
    const w = wolf ? await run(c, { intent: "hunt", handle: wolf.h }) : null;
    c.check(w?.end?.reason === "not_allowed", `a wolf: not_allowed (${said(w?.end ?? null)})`);
  },
  async verify(c) {
    const near = `x=${S.x},y=${S.y},z=${S.z},distance=..40`;
    // kill reports how many were standing: the calf, the named cow and the penned one
    c.check(/Killed 3 entities/.test(await c.world.run(`kill @e[type=cow,${near}]`)), "the other three cows were standing");
    const meat = (await c.world.count(c.bot, "beef")) + (await c.world.count(c.bot, "leather"));
    c.check(meat >= 1, `it holds what the cow dropped (${meat})`);
    c.check(await c.world.passes(`execute if entity @e[type=wolf,${near}]`), "the wolf is untouched");
  },
  cleanup: (c) => clean(c),
};

const huntSweep: Scenario = {
  name: "hands2: a sword is not swung beside a named cow, and a diamond a kid dropped there is left lying",
  timeoutMs: 120_000,
  async setup(c) {
    await checkpoint(c, ["stone_sword 1"]);
    await mobAt(c, "cow", at(4, 0, 0));
    await mobAt(c, "cow", at(4, 0, 1), `,Tags:["bessie"],CustomName:'"Bessie"'`);
    await c.world.run(`summon item ${S.x + 4.5} ${S.y} ${S.z + 2.5} {Item:{id:"minecraft:diamond",count:1}}`);
    await sleep(3000);
  },
  async act(c) {
    const cows = await mobs(c, "cow");
    c.check(cows.length === 2, `two cows in view (${cows.length})`);
    const words: string[] = [];
    for (const m of cows) words.push(said((await run(c, { intent: "hunt", handle: m.h }, 90_000)).end));
    c.check(words.filter((w) => /finished/.test(w)).length === 1 && words.some((w) => /name tag/.test(w)), `one hunted, the named one refused (${words.join(" | ")})`);
  },
  async verify(c) {
    c.check((await c.world.run(`data get entity @e[type=cow,tag=bessie,x=${S.x},y=${S.y},z=${S.z},distance=..40,limit=1] Health`)).includes("10.0f"), "the named cow beside it was not hurt");
    c.check((await c.world.count(c.bot, "diamond")) === 0, "the diamond was not picked up");
    c.check(await c.world.passes(`execute if entity @e[type=item,x=${S.x},y=${S.y},z=${S.z},distance=..40,nbt={Item:{id:"minecraft:diamond"}}]`), "it still lies there");
  },
  cleanup: (c) => clean(c),
};

const huntLeashed: Scenario = {
  name: "hands2: a cow on a lead is neither hunted nor fed: refused in words",
  timeoutMs: 120_000,
  async setup(c) {
    await checkpoint(c, ["stone_sword 1", "wheat 1"]);
    const post = at(4, 0, -4);
    await c.world.run(`setblock ${xyz(post)} oak_fence`);
    await c.world.run(`summon leash_knot ${post.x} ${post.y} ${post.z}`);
    await mobAt(c, "cow", at(5, 0, -4), `,leash:[I;${post.x},${post.y},${post.z}]`);
    await sleep(3000);
  },
  async act(c) {
    const [cow] = await mobs(c, "cow");
    c.check(Boolean(cow), "a cow in view");
    if (!cow) return;
    const hunt = await run(c, { intent: "hunt", handle: cow.h });
    c.check(hunt.end?.reason === "refused" && /lead/.test(String(hunt.end?.detail)), `hunt: refused for the lead (${said(hunt.end)})`);
    const fed = await run(c, { intent: "use", handle: cow.h, item: "wheat" });
    c.check(fed.end?.reason === "refused" && /lead/.test(String(fed.end?.detail)), `feeding: refused for the lead (${said(fed.end)})`);
  },
  async verify(c) {
    c.check(await c.world.passes(`execute if entity @e[type=cow,x=${S.x},y=${S.y},z=${S.z},distance=..40]`), "the cow is alive");
    c.check((await c.world.count(c.bot, "wheat")) === 1, "no wheat spent");
  },
  cleanup: (c) => clean(c),
};

// no region of its own, so the server's build deny may put the ground back; last, since the place is remembered
const tillUndone: Scenario = {
  name: "hands2: where the server will not take the tilling it ends protected, and nothing is journalled",
  timeoutMs: 120_000,
  setup: (c) => checkpoint(c, ["wooden_hoe 1"], false),
  async act(c) {
    const r = await run(c, { intent: "use", where: "ahead", item: "wooden_hoe" }, 60_000);
    c.check(r.end?.event === "task_failed" && r.end.reason === "protected", `protected (${said(r.end)})`);
  },
  async verify(c) {
    c.check(!(await c.world.blockIs(at(1, -1, 0), "farmland")), "no farmland stayed");
    const o = await observe(c);
    c.check((o.refused?.length ?? 0) > 0, "the place is remembered as one where its work was undone");
  },
  cleanup: (c) => clean(c, true),
};

const huntStop: Scenario = {
  name: "hands2: stop in the middle of a hunt ends it stopped and leaves the animal alive",
  timeoutMs: 120_000,
  async setup(c) {
    await checkpoint(c);
    await mobAt(c, "cow", at(12, 0, 0));
    await sleep(3000);
  },
  async act(c) {
    const [cow] = await mobs(c, "cow");
    c.check(Boolean(cow), "a cow in view");
    if (!cow) return;
    const from = c.body.mark();
    const r = await c.body.send({ intent: "hunt", handle: cow.h });
    c.check(r.type === "accepted", `hunt accepted (${r.type})`);
    await sleep(1500);
    await c.body.send({ intent: "stop" });
    let end;
    for (const until = Date.now() + 15_000; !end && Date.now() < until; await sleep(200)) end = c.body.events.slice(from).find((e) => e.taskId === r.taskId && ["task_finished", "task_failed", "task_stopped"].includes(e.event));
    c.check(end?.event === "task_stopped", `ended stopped (${said(end ?? null)})`);
  },
  async verify(c) {
    c.check(await c.world.passes(`execute if entity @e[type=cow,x=${S.x},y=${S.y},z=${S.z},distance=..40]`), "the cow is alive");
  },
  cleanup: (c) => clean(c),
};

const shearOwned: Scenario = {
  name: "hands2: shear uses the same rule: a named sheep and a sheep in a pen keep their wool",
  timeoutMs: 120_000,
  async setup(c) {
    await checkpoint(c, ["shears 1"]);
    await mobAt(c, "sheep", at(3, 0, -3), `,Color:0b,CustomName:'"Wooly"'`);
    await mobAt(c, "sheep", at(6, 0, 3), ",Color:0b");
    await ring(c, at(6, 0, 3), 2);
    await sleep(3000);
  },
  async act(c) {
    const sheep = await mobs(c, "sheep");
    c.check(sheep.length === 2, `two sheep in view (${sheep.length})`);
    const words: string[] = [];
    for (const m of sheep) words.push(said((await run(c, { intent: "shear", handle: m.h })).end));
    c.check(words.every((w) => /refused/.test(w)), `both refused (${words.join(" | ")})`);
    c.check(words.some((w) => /name tag/.test(w)) && words.some((w) => /pen/.test(w)), "one for the name tag, one for the pen");
  },
  async verify(c) {
    c.check((await c.world.count(c.bot, "white_wool")) === 0, "no wool taken");
  },
  cleanup: (c) => clean(c),
};

export default [cookBeef, smeltWood, smeltRefusals, stopSmelt, farm, farmAfterRestart, tillRefused, feed, huntCow, huntSweep, huntLeashed, huntStop, shearOwned, tillUndone];
