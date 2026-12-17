// Which stack of a tool the body takes when it carries several of one kind: the one with the most wear left. The first
// in the pack was picking the worn one (two stone pickaxes, the nearly spent one in hand). Which KIND is best is not
// decided here; callers pick the name, this picks the stack.
import type { Bot } from "mineflayer";
import type { Block } from "prismarine-block";
import { durabilityLeft } from "../senses/bands";

export interface Worn {
  maxDurability?: number | null;
  durabilityUsed?: number | null;
}

// a stack that does not wear counts as new
const left = (i: Worn): number => (i.maxDurability ? durabilityLeft(i.durabilityUsed ?? 0, i.maxDurability) : 100);

// the most wear left; the first of equals
export function freshest<T extends Worn>(stacks: readonly T[]): T | undefined {
  return stacks.reduce<T | undefined>((best, i) => (!best || left(i) > left(best) ? i : best), undefined);
}

// the stack of `name` to have in hand: the freshest, but the one already held on a tie, so the hand is never swapped for
// nothing (the result is `held` itself then).
export function stackToHold<T extends Worn & { name: string }>(items: readonly T[], held: T | null | undefined, name: string): T | undefined {
  const best = freshest(items.filter((i) => i.name === name));
  const mine = held?.name === name ? held : undefined;
  return mine && best && left(mine) >= left(best) ? mine : best;
}

export const stackFor = (bot: Bot, name: string) => stackToHold(bot.inventory.items(), bot.heldItem, name);

// mineflayer-tool takes the best tool for a block by dig time and, among tools that dig it equally fast, the first in
// the pack. Afterwards the hand is moved to a fresher stack of the same kind (the same name digs it just as fast;
// enchantments are not compared, the body carries none).
export async function equipForBlock(bot: Bot, block: Block, opts: { requireHarvest?: boolean } = {}): Promise<void> {
  await bot.tool.equipForBlock(block, opts);
  const held = bot.heldItem;
  if (!held?.maxDurability) return;
  const fresher = freshest(bot.inventory.items().filter((i) => i.name === held.name));
  if (fresher && left(fresher) > left(held)) await bot.equip(fresher, "hand");
}
