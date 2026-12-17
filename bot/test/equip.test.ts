import assert from "node:assert/strict";
import { test } from "node:test";
import { equipItem } from "../src/behaviors/equip";

type Stack = { name: string; maxDurability: number; durabilityUsed: number };
const pick = (used: number): Stack => ({ name: "stone_pickaxe", maxDurability: 131, durabilityUsed: used });

function fakeBot(items: Stack[], held: Stack | null) {
  const equipped: Stack[] = [];
  const bot = {
    inventory: { items: () => items, slots: [] as unknown[] },
    heldItem: held,
    equip: async (s: Stack) => { equipped.push(s); },
  };
  return { bot: bot as never, equipped };
}

test("equip: of two pickaxes the fresher is taken, not the first in the pack", async () => {
  const worn = pick(120), fresh = pick(0);
  const { bot, equipped } = fakeBot([worn, fresh], worn);
  assert.equal(equipItem(bot, "stone_pickaxe"), true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(equipped, [fresh]);
});

test("equip: the pickaxe already in hand stays when it is the freshest", async () => {
  const worn = pick(120), fresh = pick(0);
  const { bot, equipped } = fakeBot([worn, fresh], fresh);
  assert.equal(equipItem(bot, "stone_pickaxe"), true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(equipped, []);
});
