import type { Bot, Furnace } from "mineflayer";
import { goals } from "mineflayer-pathfinder";
import { Vec3 } from "vec3";
import { base } from "../lib/base";
import { config } from "../lib/config";
import { inventoryReply, itemCount } from "../lib/inventory";
import { logger } from "../lib/logger";
import { getMine, inMine } from "../lib/sites";
import { setStatus } from "../lib/status";
import { planCook, type CookPlan } from "./cooking-plan";
import { TaskError } from "./fail";
import { missingTool } from "./harvest";
import type { MineCtx } from "./mine";
import { furnaceUsable } from "./ore-plan";
import { pickUpBlock, put } from "./put";
import { walkTo } from "./unstuck";

const log = logger("smelt");

const FIELD_NEAR = 16; // blocks: a furnace this near is walked to rather than setting one down
const OPEN_MS = 6_000;
const POLL_MS = 400;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export interface SmeltAsk {
  item: string; // what goes in: raw_iron, beef, sand
  count?: number;
  fuel?: string;
}
export interface Smelted {
  taken: number;
  result: string;
}

const heldNames = (bot: Bot): string[] => bot.inventory.items().map((i) => i.name);

// the plan for what the pack holds now; `locked` is the fuel a furnace already has in its slot
function planFor(bot: Bot, ask: SmeltAsk, locked: string | null): CookPlan {
  const plan = planCook({
    ...ask,
    held: (n) => itemCount(bot, n),
    names: heldNames(bot),
    lockedFuel: locked,
    stackOf: (n) => bot.registry.itemsByName[n]?.stackSize ?? 64,
  });
  if (!plan.ok) throw new TaskError(plan.reason, plan.detail);
  return plan;
}

// Smelts or cooks `count` of `item` in a furnace with fuel from the pack and returns what came out. The furnace is the
// mine landing's when it is at work in the mine, else a base furnace; with one in the pack and none near, it sets one down
// here and takes it back. Only a furnace that is empty (fuel slot aside, if that holds coal) is used, and only what the
// body put in or got out of its own run is ever taken back. Throws its reason: none_held, no_recipe, refused, no_fuel,
// no_tool, smelt_failed. A stop closes the window and leaves whatever is in the furnace there.
export async function smelt(bot: Bot, ctx: MineCtx, ask: SmeltAsk): Promise<Smelted> {
  planFor(bot, ask, null); // the words before any walking
  await setStatus({ task: "smelting" });
  const spots = furnaceSpots(bot);
  if (config.placement && itemCount(bot, "furnace") > 0 && !spots.some((p) => p.distanceTo(bot.entity.position) <= FIELD_NEAR)) return smeltInField(bot, ctx, ask);
  for (const pos of spots) {
    const done = await tryFurnace(bot, ctx, pos, ask);
    if (done !== null) return done;
  }
  throw new TaskError("smelt_failed", "no furnace it may use");
}

// the landing's furnace first when the body is at work in the mine, then the base's
function furnaceSpots(bot: Bot): Vec3[] {
  const me = bot.entity.position;
  const spots: Vec3[] = [];
  const kit = getMine()?.kit.furnace;
  if (kit && inMine({ x: me.x, y: me.y, z: me.z })) spots.push(new Vec3(kit.x, kit.y, kit.z));
  return [...spots, ...base.furnaces];
}

// get_iron's smelt: raw iron on coal, as it always was; returns the ingots
export async function smeltIron(bot: Bot, ctx: MineCtx, count: number): Promise<number> {
  return (await smelt(bot, ctx, { item: "raw_iron", count, fuel: "coal" })).taken;
}

async function smeltInField(bot: Bot, ctx: MineCtx, ask: SmeltAsk): Promise<Smelted> {
  // the furnace is taken back with a pickaxe; without one it would be left standing
  const need = missingTool(bot, "furnace");
  if (need) throw new TaskError("no_tool", `it needs ${need} to take a furnace up again`);
  const { at } = await put(bot, ctx, "furnace", { word: "here" });
  try {
    const done = await tryFurnace(bot, ctx, at, ask);
    if (done === null) throw new TaskError("smelt_failed", "the furnace it set down would not open");
    return done;
  } finally {
    if (!ctx.stopping()) await pickUpBlock(bot, ctx, at).catch((err: Error) => log.warn("couldn't take the furnace back", { message: err.message }));
  }
}

// null: nothing at that spot that can be used (not there, won't open, not empty)
async function tryFurnace(bot: Bot, ctx: MineCtx, pos: Vec3, ask: SmeltAsk): Promise<Smelted | null> {
  const block = bot.blockAt(pos);
  if (!block || block.name !== "furnace") return null;
  await walkTo(bot, new goals.GoalNear(pos.x, pos.y, pos.z, 2));
  ctx.checkStop();

  let furnace: Furnace;
  try {
    furnace = await within(bot.openFurnace(block), OPEN_MS, "opening the furnace");
  } catch (err) {
    log.warn("couldn't open a furnace", { position: pos, message: (err as Error).message });
    if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
    return null;
  }
  try {
    const slots = {
      input: furnace.inputItem()?.name ?? null,
      fuel: furnace.fuelItem()?.name ?? null,
      output: furnace.outputItem()?.name ?? null,
    };
    if (!furnaceUsable(slots)) {
      log.info("furnace isn't empty, leaving it", { position: pos, slots });
      return null;
    }
    // coal already in its fuel slot is the only fuel that furnace takes: a different ask goes to the next one
    let plan: CookPlan;
    try {
      plan = planFor(bot, ask, slots.fuel);
    } catch (err) {
      if (!(err instanceof TaskError) || err.reason !== "no_fuel") throw err;
      log.info("not enough of the fuel that furnace holds, leaving it", { position: pos, fuel: slots.fuel });
      return null;
    }
    return await cook(bot, ctx, furnace, plan, slots.fuel === null);
  } finally {
    if (bot.currentWindow === furnace) bot.closeWindow(furnace);
  }
}

async function cook(bot: Bot, ctx: MineCtx, furnace: Furnace, plan: CookPlan, fuelWasEmpty: boolean): Promise<Smelted> {
  const items = bot.registry.itemsByName;
  await furnace.putFuel(items[plan.fuel.item].id, null, plan.fuel.count);
  await inventoryReply(bot);
  ctx.checkStop();
  await furnace.putInput(items[plan.input].id, null, plan.count);
  await inventoryReply(bot);

  // the output slot is the clock: the progress bar packets are not relied on
  const end = Date.now() + plan.waitMs;
  while (Date.now() < end && !ctx.stopping() && bot.currentWindow === furnace) {
    if ((furnace.outputItem()?.count ?? 0) >= plan.count) break;
    await sleep(POLL_MS);
  }
  ctx.checkStop();
  if (bot.currentWindow !== furnace) throw new TaskError("smelt_failed", "the furnace closed on it");

  const out = furnace.outputItem();
  const taken = out?.name === plan.result ? out.count : 0;
  if (taken > 0) await furnace.takeOutput();
  // whatever the run didn't use comes back: input not cooked, fuel not burnt (not a fuel slot that was already stocked)
  if (furnace.inputItem()?.name === plan.input) await furnace.takeInput();
  if (fuelWasEmpty && furnace.fuelItem()?.name === plan.fuel.item) await furnace.takeFuel();
  await inventoryReply(bot);
  log.info("smelted", { input: plan.input, wanted: plan.count, taken });
  if (taken === 0) throw new TaskError("smelt_failed", "nothing came out of the furnace");
  return { taken, result: plan.result };
}
