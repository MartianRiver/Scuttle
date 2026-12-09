import assert from "node:assert/strict";
import { test } from "node:test";
import { BURNS, SMELTS } from "../src/behaviors/cooking-table";
import { burnTicks, fuelFor, isSmeltable, planCook, recipeOf, waitMs, type CookAsk } from "../src/behaviors/cooking-plan";

const pack = (items: Record<string, number>): Pick<CookAsk, "held" | "names"> => ({ held: (n) => items[n] ?? 0, names: Object.keys(items) });
const ask = (item: string, items: Record<string, number>, rest: Partial<CookAsk> = {}): CookAsk => ({ item, ...pack(items), ...rest });

test("the tables are the game's: a furnace takes 200 ticks a food item, coal burns 1600, a plank or log 300", () => {
  assert.deepEqual(SMELTS.beef, ["cooked_beef", 200]);
  assert.deepEqual(SMELTS.raw_iron, ["iron_ingot", 200]);
  assert.deepEqual(SMELTS.cobblestone, ["stone", 200]);
  assert.deepEqual(SMELTS.sand, ["glass", 200]);
  assert.equal(BURNS.coal, 1600);
  assert.equal(BURNS.charcoal, 1600);
  assert.equal(BURNS.oak_planks, 300);
  assert.equal(BURNS.oak_log, 300);
  assert.equal(BURNS.lava_bucket, 20000);
  assert.equal(recipeOf("kelp")?.result, "dried_kelp");
  assert.ok(isSmeltable("porkchop") && isSmeltable("potato") && !isSmeltable("diamond"));
});

test("raw beef on coal: one coal cooks eight, the wait follows the ticks", () => {
  const p = planCook(ask("beef", { beef: 6, coal: 5 }));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.deepEqual([p.result, p.count, p.fuel], ["cooked_beef", 6, { item: "coal", count: 1 }]);
  assert.equal(p.waitMs, 6 * 200 * 50 + 15_000);
  const nine = planCook(ask("beef", { beef: 9, coal: 5 }));
  assert.ok(nine.ok && nine.fuel.count === 2);
  assert.equal(fuelFor("coal", 8, 200), 1);
  assert.equal(fuelFor("coal", 9, 200), 2);
  assert.equal(waitMs(1, 200), 25_000);
});

test("fuel: charcoal and coal before planks before logs, and wood needs one and a half a plank", () => {
  const first = planCook(ask("cobblestone", { cobblestone: 16, oak_log: 20, oak_planks: 20, coal: 2 }));
  assert.ok(first.ok && first.fuel.item === "coal");
  const wood = planCook(ask("cobblestone", { cobblestone: 16, oak_log: 20, oak_planks: 20 }));
  assert.ok(wood.ok && wood.fuel.item === "oak_planks" && wood.fuel.count === 11, "16 items is 3200 ticks, 300 a plank");
  const logs = planCook(ask("sand", { sand: 4, spruce_log: 5 }));
  assert.ok(logs.ok && logs.fuel.item === "spruce_log" && logs.fuel.count === 3);
  const short = planCook(ask("cobblestone", { cobblestone: 16, oak_planks: 5 }));
  assert.ok(!short.ok && short.reason === "no_fuel");
  // a fuel the mind names is the one used, and only that
  const named = planCook(ask("sand", { sand: 4, coal: 3, oak_planks: 9 }, { fuel: "oak_planks" }));
  assert.ok(named.ok && named.fuel.item === "oak_planks" && named.fuel.count === 3);
  const none = planCook(ask("sand", { sand: 4, coal: 3 }, { fuel: "oak_planks" }));
  assert.ok(!none.ok && none.reason === "no_fuel");
});

test("what it will not burn: sticks, tools, boats, lava, a stripped log, wool, the thing it is cooking", () => {
  assert.equal(burnTicks("stick"), 0);
  assert.equal(burnTicks("wooden_pickaxe"), 0);
  assert.equal(burnTicks("oak_boat"), 0);
  assert.equal(burnTicks("lava_bucket"), 0);
  assert.equal(burnTicks("stripped_oak_log"), 0);
  assert.equal(burnTicks("white_wool"), 0);
  assert.equal(burnTicks("coal_block"), 0);
  const refused = planCook(ask("sand", { sand: 2, stick: 9 }, { fuel: "stick" }));
  assert.ok(!refused.ok && refused.reason === "refused");
  // logs smelt to charcoal; cooking logs on logs never burns the very stack it cooks
  const own = planCook(ask("oak_log", { oak_log: 4 }));
  assert.ok(!own.ok && own.reason === "no_fuel");
});

test("what it will not cook: its gear, what a furnace makes, what it does not hold", () => {
  const gear = planCook(ask("iron_pickaxe", { iron_pickaxe: 1, coal: 4 }));
  assert.ok(!gear.ok && gear.reason === "refused");
  const armour = planCook(ask("chainmail_helmet", { chainmail_helmet: 1, coal: 4 }));
  assert.ok(!armour.ok && armour.reason === "refused");
  const made = planCook(ask("cooked_beef", { cooked_beef: 3, coal: 4 }));
  assert.ok(!made.ok && made.reason === "no_recipe" && /give it beef/.test(made.detail));
  const nothing = planCook(ask("diamond", { diamond: 3, coal: 4 }));
  assert.ok(!nothing.ok && nothing.reason === "no_recipe");
  const none = planCook(ask("beef", { coal: 4 }));
  assert.ok(!none.ok && none.reason === "none_held");
});

test("the count is cut to what it holds and to one stack, never refused for being short", () => {
  const few = planCook(ask("raw_iron", { raw_iron: 3, coal: 4 }, { count: 20 }));
  assert.ok(few.ok && few.count === 3);
  const many = planCook(ask("cobblestone", { cobblestone: 200, coal: 9 }, { count: 100 }));
  assert.ok(many.ok && many.count === 64 && many.fuel.count === 8);
  const odd = planCook(ask("clay_ball", { clay_ball: 40, coal: 9 }, { stackOf: () => 16 }));
  assert.ok(odd.ok && odd.count === 16);
});

test("a furnace that already holds fuel takes only that fuel", () => {
  const coalLocked = planCook(ask("beef", { beef: 4, coal: 2, oak_planks: 9 }, { lockedFuel: "coal" }));
  assert.ok(coalLocked.ok && coalLocked.fuel.item === "coal");
  const wrong = planCook(ask("beef", { beef: 4, oak_planks: 9 }, { lockedFuel: "coal" }));
  assert.ok(!wrong.ok && wrong.reason === "no_fuel");
  const askedOther = planCook(ask("beef", { beef: 4, coal: 2, oak_planks: 9 }, { lockedFuel: "coal", fuel: "oak_planks" }));
  assert.ok(!askedOther.ok && askedOther.reason === "no_fuel");
});
