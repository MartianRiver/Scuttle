// The one use door: nothing right-clicks a block or an animal with an item in hand without this file asking first.
// Like the place door, the check and the call are one synchronous step. A block use goes through the policy (the hoe,
// seeds, bone meal) and what it changes is journalled as the body's own; an animal use goes through the animal rule
// (name tag, lead, tame, pen) read again at this moment, so an animal named or penned mid-walk is still refused.
import type { Bot } from "mineflayer";
import type { Block } from "prismarine-block";
import type { Entity } from "prismarine-entity";
import { Vec3 } from "vec3";
import { TaskError } from "../behaviors/fail";
import { noteRefused } from "../behaviors/refused";
import { feedRefusal, ownerRefusal, type MobRefusal } from "../behaviors/mob-plan";
import { done, GateRefusal, placeBudget, worldOf } from "./gate";
import { warmLedger } from "./ledger-state";
import { mobState } from "./mobs";
import { check, type Op, type UseKind } from "./policy";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SETTLE_MS = 1_500; // for the server's answer to show in the world

// right-clicks the top of `click` (a block) with the item in hand: `at` is the cell the use changes (the ground for a
// hoe, the cell over farmland for seeds, the crop for bone meal). Throws GateRefusal when the policy says no, TaskError
// `none_held` when the item is not in hand, `stuck` when the server did not do it. Returns what `at` holds afterwards.
export async function useOnBlock(bot: Bot, click: Block, at: Vec3, kind: UseKind, item: string, job: string): Promise<string> {
  if (bot.heldItem?.name !== item) throw new TaskError("none_held", "it does not hold that in hand");
  const op: Op = { kind: "use", use: kind, pos: at, against: click.position, block: item, job };
  await warmLedger(at);
  const verdict = check(op, worldOf(bot, op));
  if (!verdict.ok) throw new GateRefusal(verdict);
  const before = bot.blockAt(at)?.name ?? "air";
  const held = bot.heldItem.count;
  await bot.activateBlock(click, new Vec3(0, 1, 0));
  const after = await settle(bot, at, before, kind === "bonemeal" ? () => (bot.heldItem?.name === item ? bot.heldItem.count : 0) < held : undefined);
  // the plan was checked against the world just now, so a till or a plant that changed nothing was turned down by the server
  if (kind !== "bonemeal" && after === before) {
    noteRefused(at.x, at.z);
    throw new TaskError("protected", "the server would not do it, so it may not work the ground near there");
  }
  if (kind === "bonemeal" && after === null) throw new TaskError("stuck", "the server would not take the bone meal");
  if (kind === "bonemeal") return (after ?? before) as string;
  // WorldGuard puts the old block back a moment after the packet: a change that does not stay is a refusal like a dig's
  await sleep(500);
  if ((bot.blockAt(at)?.name ?? before) === before) {
    noteRefused(at.x, at.z);
    throw new TaskError("protected", "the server undid it, so it may not work the ground near there");
  }
  placeBudget.spend(job, Date.now());
  done(op, before, after as string);
  return after as string;
}

// waits for the cell to change, or for `used` to say the item was spent; null when neither happened
async function settle(bot: Bot, at: Vec3, before: string, used?: () => boolean): Promise<string | null> {
  for (const until = Date.now() + SETTLE_MS; Date.now() < until; await sleep(100)) {
    const now = bot.blockAt(at)?.name ?? before;
    if (used ? used() : now !== before) return now;
  }
  return used ? null : (bot.blockAt(at)?.name ?? before);
}

export type EntityUse = { verb: "shear" } | { verb: "feed"; item: string };

// the animal rule at this moment, as the refusal it would end with
export function refusalFor(bot: Bot, e: Entity, use: EntityUse): MobRefusal | null {
  const state = mobState(bot, e);
  return use.verb === "feed" ? feedRefusal(e.name, use.item, state.read, state.enclosed) : e.name === "sheep" ? ownerRefusal(state.read, state.enclosed) : { reason: "not_allowed", detail: "it only shears sheep" };
}

// right-clicks an animal with the item in hand; refuses an animal that is somebody's. The caller has walked within reach.
export async function useOnEntity(bot: Bot, e: Entity, use: EntityUse): Promise<void> {
  const item = use.verb === "feed" ? use.item : "shears";
  if (bot.heldItem?.name !== item) throw new TaskError("none_held", "it does not hold that in hand");
  const no = refusalFor(bot, e, use);
  if (no) throw new TaskError(no.reason, no.detail);
  await bot.activateEntity(e);
}
