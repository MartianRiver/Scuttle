import type { Bot } from "mineflayer";
import type { Block } from "prismarine-block";
import { TaskError } from "../behaviors/fail";

// a full block right above a chest keeps it shut, as in the game: the window never opens
export function roofed(bot: Bot, chest: Block): boolean {
  const above = bot.blockAt(chest.position.offset(0, 1, 0));
  return !!above && above.boundingBox === "block" && !above.transparent;
}

export async function openChestIn(bot: Bot, chest: Block) {
  if (roofed(bot, chest)) throw new TaskError("blocked", "that chest has a solid block right above it, so it cannot be opened; dig the block above it out first");
  try {
    return await bot.openChest(chest);
  } catch (err) {
    if (/windowOpen/.test((err as Error).message)) throw new TaskError("blocked", "the chest would not open; something may be on or over it");
    throw err;
  }
}
