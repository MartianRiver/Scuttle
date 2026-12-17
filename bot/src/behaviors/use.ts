// `use {handle | where, item?}`: right-click with an item, the way a player does. A hoe on grass or dirt tills it, seeds
// (or a carrot or potato) in farmland plant a crop, bone meal goes on a crop the body planted, shears on a sheep and a
// farm animal's food on that animal feed it. Every change goes through lib/use-door.ts, which asks the policy and the
// animal rule at the moment of the use and writes the journal; this is the walk, the item in hand and the words.
import type { Bot } from "mineflayer";
import { goals } from "mineflayer-pathfinder";
import { Vec3 } from "vec3";
import { dig } from "../lib/collect";
import { GateRefusal, nameAtOf, taskErrorOf } from "../lib/gate";
import { itemCount } from "../lib/inventory";
import { reachTo } from "../lib/mobs";
import { stackFor } from "../lib/stacks";
import { setStatus } from "../lib/status";
import { refusalFor, useOnBlock, useOnEntity } from "../lib/use-door";
import { FEEDS } from "./mob-plan";
import { TaskError } from "./fail";
import type { MineCtx } from "./mine";
import { cardinalOfYaw } from "./put-plan";
import { aimAt, planBlockUse } from "./use-plan";
import { shear } from "./shear";
import { walkWithin } from "./walk";
import type { Entity } from "prismarine-entity";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BLOCK_REACH = 3.5; // blocks from the eyes to the block it clicks, inside what the server allows
const ENTITY_REACH = 3;
const WALK_MS = 20_000;
const FED_MS = 1_500;

export type UseTarget = { kind: "block"; pos: Vec3 } | { kind: "entity"; id: number } | { kind: "aim"; where: "ahead" | "here" };

// the cell the feet are in: standing on farmland or a path (a block 1/16 short of full) puts the feet at y.9375, which is
// still the cell over it
const cellOf = (v: Vec3): Vec3 => new Vec3(Math.floor(v.x), Math.floor(v.y + 0.1), Math.floor(v.z));

// Throws its reason as the message: none_held, not_allowed, no_room, refused, protected, stale_handle, no_wool, stuck.
// `approach` is the go_to walk to an animal's handle.
export async function use(bot: Bot, ctx: MineCtx, target: UseTarget, itemAsked: string | undefined, approach: () => Promise<void>): Promise<{ detail: string }> {
  const item = itemAsked ?? bot.heldItem?.name;
  if (!item) throw new TaskError("none_held", "it holds nothing; name the item to use");
  if (!bot.inventory.items().some((i) => i.name === item)) throw new TaskError("none_held", "it holds none of that");
  await setStatus({ task: `using ${item.replace(/_/g, " ")}` });
  if (target.kind === "entity") return useOnAnimal(bot, ctx, target.id, item, approach);
  return useOnGround(bot, ctx, target, item);
}

async function equipItem(bot: Bot, item: string): Promise<void> {
  const held = stackFor(bot, item);
  if (!held) throw new TaskError("none_held", "it holds none of that");
  if (held !== bot.heldItem) await bot.equip(held, "hand");
}

async function useOnGround(bot: Bot, ctx: MineCtx, target: Exclude<UseTarget, { kind: "entity" }>, item: string): Promise<{ detail: string }> {
  const nameAt = nameAtOf(bot);
  const aimed = () => {
    if (target.kind === "aim") return aimAt(target.where, cellOf(bot.entity.position), cardinalOfYaw(bot.entity.yaw), (p) => nameAt(p));
    const name = nameAt(target.pos);
    return name === null ? null : { pos: { x: target.pos.x, y: target.pos.y, z: target.pos.z }, name };
  };
  const first = aimed();
  if (!first) throw new TaskError("stale_handle", "it cannot see that block");
  const plan = planBlockUse(item, first, nameAt);
  if (!plan.ok) throw new TaskError(plan.reason, plan.detail);

  const click = new Vec3(plan.use.click.x, plan.use.click.y, plan.use.click.z);
  const at = new Vec3(plan.use.at.x, plan.use.at.y, plan.use.at.z);
  if (bot.entity.position.offset(0, 1.62, 0).distanceTo(click.offset(0.5, 1, 0.5)) > BLOCK_REACH) {
    await walkWithin(bot, new goals.GoalNear(click.x, click.y, click.z, 2), WALK_MS);
    ctx.checkStop();
  }
  await equipItem(bot, item);
  ctx.checkStop();

  const job = `use@${Date.now()}`;
  try {
    if (plan.use.clear) {
      const weed = bot.blockAt(new Vec3(plan.use.clear.x, plan.use.clear.y, plan.use.clear.z));
      if (weed) {
        const v = await dig(bot, weed, ctx.stopping, job, { physical: false });
        if (!v.ok) throw taskErrorOf(v);
        await equipItem(bot, item); // the dig took up whatever suits the weed
      }
    }
    const block = bot.blockAt(click);
    if (!block) throw new TaskError("stale_handle", "it cannot see that block");
    // read again at the moment of use: what it planned has to still be there
    const again = planBlockUse(item, { pos: plan.use.click, name: block.name }, nameAt);
    if (!again.ok) throw new TaskError(again.reason, again.detail);
    const after = await useOnBlock(bot, block, at, plan.use.kind, item, job);
    return { detail: plan.use.kind === "till" ? "tilled the ground into farmland" : plan.use.kind === "plant" ? `planted ${after.replace(/_/g, " ")}` : "used bone meal on its crop" };
  } catch (err) {
    if (err instanceof GateRefusal) throw err.verdict.reason === "not_allowed" ? new TaskError("not_allowed", err.verdict.detail) : taskErrorOf(err.verdict);
    throw err;
  }
}

async function useOnAnimal(bot: Bot, ctx: MineCtx, id: number, item: string, approach: () => Promise<void>): Promise<{ detail: string }> {
  const live = (): Entity => {
    const e = bot.entities[id];
    if (!e) throw new TaskError("stale_handle", "that animal has gone");
    return e;
  };
  const first = live();
  if (item === "shears") {
    if (first.name !== "sheep") throw new TaskError("not_allowed", "it only shears sheep");
    return shear(bot, ctx, id, approach);
  }
  if (!FEEDS[first.name ?? ""]?.includes(item)) throw new TaskError("not_allowed", `a ${(first.name ?? "that").replace(/_/g, " ")} takes ${(FEEDS[first.name ?? ""] ?? ["nothing from it"]).join(" or ").replace(/_/g, " ")}`);

  // the animal rule before any walking: a pen it cannot get into would be a long walk to a refusal
  const owned = refusalFor(bot, first, { verb: "feed", item });
  if (owned) throw new TaskError(owned.reason, owned.detail);
  await approach();
  ctx.checkStop();
  if (reachTo(bot, live()) > ENTITY_REACH) {
    const e = live();
    await walkWithin(bot, new goals.GoalNear(e.position.x, e.position.y, e.position.z, 1), WALK_MS);
    ctx.checkStop();
  }
  await equipItem(bot, item);
  ctx.checkStop();
  const before = itemCount(bot, item);
  await useOnEntity(bot, live(), { verb: "feed", item });
  for (const until = Date.now() + FED_MS; Date.now() < until && itemCount(bot, item) >= before; await sleep(100));
  if (itemCount(bot, item) >= before) throw new TaskError("stuck", "the animal would not take it, it may be too young, too soon after feeding or in the way");
  return { detail: `fed a ${(first.name ?? "animal").replace(/_/g, " ")}` };
}
