// Which stack of a tool the body takes when it carries several of one kind.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot } from "mineflayer";
import type { Block } from "prismarine-block";
import { equipForBlock, freshest, stackFor, stackToHold } from "../src/lib/stacks";

const pick = (id: string, used: number, max = 131) => ({ id, name: "stone_pickaxe", maxDurability: max, durabilityUsed: used });
const sword = { id: "s", name: "stone_sword", maxDurability: 131, durabilityUsed: 0 };
const block = {} as Block;

test("the stack with the most wear left wins, the first of equals, and a stack that does not wear counts as new", () => {
  const worn = pick("worn", 120);
  const fresh = pick("fresh", 10);
  assert.equal(freshest([worn, fresh])?.id, "fresh");
  assert.equal(freshest([fresh, worn])?.id, "fresh");
  assert.equal(freshest([pick("a", 10), pick("b", 10)])?.id, "a");
  assert.equal(freshest([{ id: "s", name: "stick" }, worn])?.id, "s");
  assert.equal(freshest([]), undefined);
});

test("stackToHold keeps what is in hand on a tie and swaps a worn one for a fresher one of the same name", () => {
  const worn = pick("worn", 120);
  const fresh = pick("fresh", 10);
  const twin = pick("twin", 10);
  const all = [worn, fresh, twin, sword];
  assert.equal(stackToHold(all, null, "stone_pickaxe")?.id, "fresh");
  assert.equal(stackToHold(all, worn, "stone_pickaxe")?.id, "fresh");
  assert.equal(stackToHold(all, twin, "stone_pickaxe")?.id, "twin");
  assert.equal(stackToHold(all, sword, "stone_pickaxe")?.id, "fresh"); // another kind in hand
  assert.equal(stackToHold(all, null, "iron_pickaxe"), undefined);
});

// a bot that holds `held`, carries `items`, and whose tool plugin leaves the hand as it is (the held tool digs as fast)
function fake(items: ReturnType<typeof pick>[], held: ReturnType<typeof pick> | null) {
  const equipped: string[] = [];
  const bot = {
    heldItem: held,
    inventory: { items: () => items },
    tool: { equipForBlock: async () => {} },
    equip: async (i: { id: string }) => {
      equipped.push(i.id);
    },
  } as unknown as Bot;
  return { bot, equipped };
}

test("after the tool plugin has chosen, the hand moves to a fresher stack of the same kind", async () => {
  const worn = pick("worn", 120);
  const fresh = pick("fresh", 10);
  const a = fake([worn, fresh], worn);
  await equipForBlock(a.bot, block, { requireHarvest: true });
  assert.deepEqual(a.equipped, ["fresh"]);
  const b = fake([worn, fresh], fresh);
  await equipForBlock(b.bot, block);
  assert.deepEqual(b.equipped, []);
  const c = fake([], null); // bare hands: nothing to compare
  await equipForBlock(c.bot, block);
  assert.deepEqual(c.equipped, []);
});

test("stackFor reads the pack and the hand of a bot", () => {
  const worn = pick("worn", 120);
  const fresh = pick("fresh", 10);
  assert.equal(stackFor(fake([worn, fresh], worn).bot, "stone_pickaxe")?.id, "fresh");
});
