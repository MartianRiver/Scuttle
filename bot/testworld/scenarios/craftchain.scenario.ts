// Crafting what is reachable from the pack (logs to planks to sticks to a tool, a table from planks) and the table in a
// 1-wide dug stair, where it goes in a niche cut in the rock beside the body. Each starts from the strip checkpoint (a built
// column of stone under a region the bot may dig in); facts come from the server.
import { go, said } from "./handsb.scenario";
import { checkpoint, feet, tidy, TOP, X0, Z0 } from "./strip.scenario";
import { sleep, type BodyEvent, type Ctx, type Pos, type Scenario } from "./lib";

const REACH = 440;
const count = (c: Ctx, item: string) => c.world.count(c.bot, item);

const ensureFromLogs: Scenario = (() => {
  let end: BodyEvent | null = null;
  let held = { pick: 0, log: 0, stick: 0, planks: 0 };
  return {
    name: "craft chain: ensure pickaxe at a table makes planks and sticks from logs for a stone pickaxe",
    timeoutMs: 120_000,
    view: { x: X0, y: 75, z: Z0 },
    async setup(c) {
      await checkpoint(c, ["oak_log 2", "cobblestone 3"], REACH);
      await c.world.run(`setblock ${X0 + 1} ${TOP} ${Z0} crafting_table`);
      await sleep(1500);
    },
    async act(c) {
      end = (await go(c, { intent: "ensure", what: "pickaxe" }, 90_000)).end;
      held = { pick: await count(c, "stone_pickaxe"), log: await count(c, "oak_log"), stick: await count(c, "stick"), planks: await count(c, "oak_planks") };
    },
    async verify(c) {
      c.check(end?.event === "task_finished", `ensure pickaxe finishes (${said(end)})`);
      c.check(held.pick === 1, `a stone pickaxe was made (${held.pick})`);
      c.check(held.log === 1 && held.planks === 2 && held.stick === 2, `from one log: two planks and two sticks left over (${JSON.stringify(held)})`);
    },
    async cleanup(c) {
      await tidy(c, REACH);
    },
  };
})();

const craftFromLogs: Scenario = (() => {
  let end: BodyEvent | null = null;
  let held = { pick: 0, table: 0, log: 0 };
  let tableOnGround = true;
  let short: BodyEvent | null = null;
  return {
    name: "craft chain: craft wooden_pickaxe from logs alone makes the table, planks and sticks, and takes the table back",
    timeoutMs: 180_000,
    view: { x: X0, y: 75, z: Z0 },
    async setup(c) {
      await checkpoint(c, ["birch_log 3"], REACH);
    },
    async act(c) {
      end = (await go(c, { intent: "craft", item: "wooden_pickaxe" }, 120_000)).end;
      held = { pick: await count(c, "wooden_pickaxe"), table: await count(c, "crafting_table"), log: await count(c, "birch_log") };
      const around = await Promise.all(c.world.cells({ x: X0 - 3, y: TOP, z: Z0 - 3 }, { x: X0 + 3, y: TOP + 1, z: Z0 + 3 }).map((p) => c.world.blockIs(p, "crafting_table")));
      tableOnGround = around.some(Boolean);
      await c.world.run(`clear ${c.bot}`);
      await c.world.run(`give ${c.bot} cobblestone 1`);
      short = (await go(c, { intent: "craft", item: "stone_pickaxe" }, 30_000)).end;
    },
    async verify(c) {
      c.check(end?.event === "task_finished", `craft finishes (${said(end)})`);
      c.check(held.pick === 1 && held.table === 1 && held.log === 0, `a wooden pickaxe, the table in the pack again, the logs spent (${JSON.stringify(held)})`);
      c.check(!tableOnGround, "no table left standing on the ground");
      c.check(short?.event === "task_failed" && short.reason === "missing" && JSON.stringify(short.missing) === JSON.stringify({ cobblestone: 2, stick: 2 }), `a stone pickaxe with one cobblestone and no wood says what it lacks (${said(short)} ${JSON.stringify(short?.missing)})`);
    },
    async cleanup(c) {
      await tidy(c, REACH);
    },
  };
})();

// the pack already covers the recipe but there is no table anywhere: planks over the recipe's own make one
const tableFromPlanks: Scenario = (() => {
  let end: BodyEvent | null = null;
  let held = { pick: 0, table: 0, planks: 0 };
  let none: BodyEvent | null = null;
  return {
    name: "craft chain: planks and sticks that cover the recipe, no table anywhere: the spare planks make one",
    timeoutMs: 120_000,
    view: { x: X0, y: 75, z: Z0 },
    async setup(c) {
      await checkpoint(c, ["oak_planks 7", "stick 2"], REACH);
    },
    async act(c) {
      end = (await go(c, { intent: "craft", item: "wooden_pickaxe" }, 90_000)).end;
      held = { pick: await count(c, "wooden_pickaxe"), table: await count(c, "crafting_table"), planks: await count(c, "oak_planks") };
      await c.world.run(`clear ${c.bot}`);
      await c.world.run(`give ${c.bot} oak_planks 6`);
      await c.world.run(`give ${c.bot} stick 2`);
      none = (await go(c, { intent: "craft", item: "wooden_pickaxe" }, 30_000)).end;
    },
    async verify(c) {
      c.check(end?.event === "task_finished", `craft finishes (${said(end)})`);
      c.check(held.pick === 1 && held.table === 1 && held.planks === 0, `a pickaxe and a table in the pack, the planks spent (${JSON.stringify(held)})`);
      c.check(none?.event === "task_failed" && none.reason === "missing" && JSON.stringify(none.missing) === JSON.stringify({ planks: 1 }), `six planks do not cover a table and a head, and it says short of planks (${said(none)} ${JSON.stringify(none?.missing)})`);
    },
    async cleanup(c) {
      await tidy(c, REACH);
    },
  };
})();

// the stair the body digs itself, then a craft in it
// the four cells beside the feet; one that is open after the craft and was not before is the niche
const sides = (p: Pos): Pos[] => [{ ...p, x: p.x + 1 }, { ...p, x: p.x - 1 }, { ...p, z: p.z + 1 }, { ...p, z: p.z - 1 }];

// `mid`: the body is walked back up the stair to the fourth step first, so the way on is open ahead as well as behind
function inStair(name: string, pack: string[], mid: boolean): Scenario {
  let down: BodyEvent | null = null;
  let end: BodyEvent | null = null;
  let at: Pos = { x: 0, y: 0, z: 0 };
  let niches = 0;
  let held = { pick: 0, table: 0 };
  let up: BodyEvent | null = null;
  let again: BodyEvent | null = null;
  let niches2 = 0;
  return {
    name,
    timeoutMs: 300_000,
    view: { x: X0, y: 75, z: Z0 },
    async setup(c) {
      await checkpoint(c, ["iron_pickaxe 1"], REACH);
    },
    async act(c) {
      down = (await go(c, { intent: "dig_down", to: TOP - 6 }, 200_000)).end;
      at = await feet(c);
      await c.world.run(`clear ${c.bot}`);
      for (const g of ["iron_pickaxe 1", ...pack]) await c.world.run(`give ${c.bot} ${g}`);
      if (mid) await c.world.run(`tp ${c.bot} ${X0 + 3}.5 ${TOP - 3} ${Z0}.5`);
      await sleep(1500);
      const before = await Promise.all(sides(await feet(c)).map((p) => c.world.blockIs(p, "air")));
      end = (await go(c, { intent: "craft", item: "wooden_pickaxe" }, 120_000)).end;
      const now = await feet(c);
      const air = await Promise.all(sides(now).map((p) => c.world.blockIs(p, "air")));
      niches = air.filter((open, i) => open && !before[i]).length;
      held = { pick: await count(c, "wooden_pickaxe"), table: await count(c, "crafting_table") };
      // a second craft on the same spot sets the table in the niche that is already there
      for (const g of ["oak_planks 3", "stick 2"]) await c.world.run(`give ${c.bot} ${g}`);
      again = (await go(c, { intent: "craft", item: "wooden_axe" }, 120_000)).end;
      const after = await Promise.all(sides(await feet(c)).map((p) => c.world.blockIs(p, "air")));
      niches2 = after.filter((open, i) => open && !before[i]).length;
      up = (await go(c, { intent: "climb_up" }, 90_000)).end;
    },
    async verify(c) {
      c.check(down?.event === "task_finished" && at.y < TOP - 3, `the stair is dug and the body is in it (${said(down)} y ${at.y})`);
      c.check(end?.event === "task_finished", `craft finishes in the stair (${said(end)})`);
      c.check(held.pick === 1 && held.table === 1, `a wooden pickaxe made, the table taken back (${JSON.stringify(held)})`);
      c.check(niches === 1, `one niche cut in the wall beside it (${niches})`);
      c.check(again?.event === "task_finished" && niches2 === 1, `a second craft there reuses the niche (${said(again)}, ${niches2} open)`);
      c.check(up?.event === "task_finished", `the way out was never shut: climb_up finishes (${said(up)})`);
    },
    async cleanup(c) {
      await tidy(c, REACH);
    },
  };
}

export const stairWithTable = inStair("craft chain: a table in the pack goes in a niche at the dead end of a 1-wide stair, and the craft finishes", ["crafting_table 1", "oak_planks 3", "stick 2"], false);
export const stairFromLogs = inStair("craft chain: logs alone halfway down a 1-wide stair become the table, the planks and sticks, and the pickaxe", ["oak_log 3"], true);

// no pickaxe to cut a niche with: it says so and keeps the table, and the stair is as it was
const stairNoPick: Scenario = (() => {
  let end: BodyEvent | null = null;
  let held = 0;
  return {
    name: "craft chain: in a 1-wide stair with no pickaxe the craft ends no_room in words and the table stays in the pack",
    timeoutMs: 300_000,
    view: { x: X0, y: 75, z: Z0 },
    async setup(c) {
      await checkpoint(c, ["iron_pickaxe 1"], REACH);
    },
    async act(c) {
      await go(c, { intent: "dig_down", to: TOP - 6 }, 200_000);
      await c.world.run(`clear ${c.bot}`);
      for (const g of ["crafting_table 1", "oak_planks 3", "stick 2"]) await c.world.run(`give ${c.bot} ${g}`);
      await sleep(1000);
      end = (await go(c, { intent: "craft", item: "wooden_pickaxe" }, 60_000)).end;
      held = await count(c, "crafting_table");
    },
    async verify(c) {
      c.check(end?.event === "task_failed" && end.reason === "no_room", `ends no_room (${said(end)})`);
      c.check(/pickaxe/.test(String(end?.detail ?? "")) && !/\d/.test(String(end?.detail ?? "")), `and says why in words (${end?.detail})`);
      c.check(held === 1, `the table is still in the pack (${held})`);
    },
    async cleanup(c) {
      await tidy(c, REACH);
    },
  };
})();

export default [ensureFromLogs, craftFromLogs, stairWithTable, stairFromLogs, stairNoPick, tableFromPlanks] satisfies Scenario[];
