import assert from "node:assert/strict";
import { test } from "node:test";
import { armourPoints, bestWeapon, chooseStance, cooldownMs, isBystander, weaponFor, type Fighter } from "../src/behaviors/stance";

const me = (o: Partial<Fighter> = {}): Fighter => ({ health: 20, weapon: "iron_sword", armour: 0, x: 0, y: 0, z: 0, ...o });
const mob = (name: string, x: number, id = x) => ({ id, name, x, y: 0, z: 0 });

test("bare hands always run", () => {
  assert.deepEqual(chooseStance(me({ weapon: null }), [mob("zombie", 3)], false), { act: "flee", why: "bare hands" });
});

test("armed and healthy, a zombie or two are fought, nearest first", () => {
  const s = chooseStance(me(), [mob("zombie", 6), mob("husk", 3)], false);
  assert.equal(s.act, "fight");
  assert.equal(s.act === "fight" && s.target.name, "husk");
});

test("three melee mobs are too many without armour, fine with it", () => {
  const three = [mob("zombie", 3), mob("zombie", 4), mob("spider", 5)];
  assert.equal(chooseStance(me(), three, false).act, "flee");
  assert.equal(chooseStance(me({ armour: armourPoints(["iron_chestplate", "iron_leggings"]) }), three, false).act, "fight");
});

test("a creeper anywhere in the mix means running, so do witches and neutrals", () => {
  assert.equal(chooseStance(me(), [mob("zombie", 3), mob("creeper", 8)], false).act, "flee");
  assert.equal(chooseStance(me(), [mob("witch", 5)], false).act, "flee");
  const s = chooseStance(me(), [mob("enderman", 4)], false);
  assert.deepEqual(s, { act: "flee", why: "enderman is left alone" });
});

test("health: fights start from 12, carry on down to 8", () => {
  assert.equal(chooseStance(me({ health: 11 }), [mob("zombie", 3)], false).act, "flee");
  assert.equal(chooseStance(me({ health: 11 }), [mob("zombie", 3)], true).act, "fight");
  assert.equal(chooseStance(me({ health: 7 }), [mob("zombie", 3)], true).act, "flee");
});

test("a lone skeleton close by is closed on when healthy; far, hurt or with company it is run from", () => {
  assert.equal(chooseStance(me(), [mob("skeleton", 6)], false).act, "fight");
  assert.equal(chooseStance(me(), [mob("skeleton", 14)], false).act, "flee");
  assert.equal(chooseStance(me({ health: 13 }), [mob("skeleton", 6)], false).act, "flee");
  assert.equal(chooseStance(me(), [mob("skeleton", 6), mob("skeleton", -6)], false).act, "flee");
  assert.equal(chooseStance(me(), [mob("skeleton", 6), mob("zombie", 3)], false).act, "flee");
});

test("the best weapon is the most damage over time, not the biggest hit", () => {
  assert.equal(bestWeapon(["dirt", "iron_axe", "iron_sword"]), "iron_sword");
  assert.equal(bestWeapon(["stone_axe", "wooden_sword"]), "stone_axe");
  assert.equal(bestWeapon(["dirt", "stick"]), null);
});

test("armour points from what is worn", () => {
  assert.equal(armourPoints(["diamond_helmet", "diamond_chestplate", "diamond_leggings", "diamond_boots"]), 20);
  assert.equal(armourPoints(["turtle_helmet", "leather_boots", "elytra"]), 3);
});

test("a swing waits for the full cooldown and a little more", () => {
  assert.equal(cooldownMs("iron_sword", () => 0), 625);
  assert.equal(cooldownMs("wooden_axe", () => 0), 1250);
  assert.ok(cooldownMs("iron_sword", () => 1) > 700);
  assert.equal(cooldownMs(null, () => 0), 250);
});

test("a sword waits while someone stands by the target; an axe swings anyway", () => {
  assert.equal(weaponFor(["iron_sword"], false), "iron_sword");
  assert.equal(weaponFor(["iron_sword"], true), "wait");
  assert.equal(weaponFor(["iron_sword", "stone_axe"], true), "stone_axe");
  assert.equal(weaponFor(["iron_axe"], true), "iron_axe");
});

test("bystanders: players, pets, villagers, golems and neutrals; not the mobs being fought", () => {
  assert.equal(isBystander("player", "player"), true);
  assert.equal(isBystander("animal", "wolf"), true);
  assert.equal(isBystander("passive", "villager"), true);
  assert.equal(isBystander("mob", "iron_golem"), true);
  assert.equal(isBystander("hostile", "zombified_piglin"), true);
  assert.equal(isBystander("hostile", "zombie"), false);
  assert.equal(isBystander("projectile", "arrow"), false);
  assert.equal(isBystander("other", "item"), false);
});

// --- guarding a player ---

import { GUARD, guardTarget } from "../src/behaviors/stance";

const ward = { x: 0, y: 0, z: 0 };
const guarding = (self: Fighter, threats: ReturnType<typeof mob>[], fighting = false) => chooseStance(self, threats, fighting, ward);

test("guarding: bare hands fight where they would run", () => {
  assert.equal(guarding(me({ weapon: null }), [mob("zombie", 3)]).act, "fight");
  assert.equal(chooseStance(me({ weapon: null }), [mob("zombie", 3)], false).act, "flee");
});

test("guarding: creepers and skeletons are fought, a skeleton with company too", () => {
  assert.equal(guarding(me(), [mob("creeper", 5)]).act, "fight");
  assert.equal(guarding(me(), [mob("skeleton", 11)]).act, "fight"); // beyond the usual chase: not a reason to run
  assert.equal(guarding(me(), [mob("skeleton", 6), mob("zombie", 3)]).act, "fight");
  assert.equal(guarding(me({ health: 11 }), [mob("skeleton", 6)]).act, "fight");
});

test("guarding: the retreat threshold stays, the start threshold is 10", () => {
  assert.equal(guarding(me({ health: 9 }), [mob("zombie", 3)]).act, "flee");
  assert.equal(guarding(me({ health: GUARD.fightFrom }), [mob("zombie", 3)]).act, "fight");
  assert.equal(guarding(me({ health: 8 }), [mob("zombie", 3)], true).act, "fight");
  assert.equal(guarding(me({ health: 7 }), [mob("zombie", 3)], true).act, "flee");
  assert.deepEqual(guarding(me({ health: 5 }), [mob("creeper", 3)]), { act: "flee", why: "low health" });
});

test("guarding: witches and neutrals are still run from, and too many at once", () => {
  assert.equal(guarding(me(), [mob("zombie", 3), mob("witch", 8)]).act, "flee");
  assert.deepEqual(guarding(me(), [mob("enderman", 4)]), { act: "flee", why: "enderman is left alone" });
  const four = [mob("zombie", 1), mob("zombie", 2), mob("zombie", 3), mob("creeper", 4)];
  assert.equal(guarding(me(), four).act, "flee");
  assert.equal(guarding(me({ armour: 15 }), four).act, "fight");
});

test("guarding: the target is what is nearest the ward, a creeper winning over a slightly nearer zombie", () => {
  const s = me({ x: 6 }); // the body stands at x 6
  const at = (id: number, name: string, x: number, z = 0) => ({ id, name, x, y: 0, z });
  assert.equal(guardTarget(s, [at(1, "zombie", 9, 1), at(2, "zombie", 2, 2)], ward).id, 2);
  assert.equal(guardTarget(s, [at(1, "zombie", 4, 1), at(2, "creeper", 6, 2)], ward).id, 2);
  assert.equal(guardTarget(s, [at(1, "zombie", 4, 1), at(2, "creeper", 8, 2)], ward).id, 1);
  // equal from the ward: the one nearer the body
  assert.equal(guardTarget(s, [at(1, "zombie", -4), at(2, "zombie", 4)], ward).id, 2);
});

test("the sweep guard protects players only when not guarding", () => {
  assert.equal(isBystander("player", "player", true), false);
  assert.equal(isBystander("player", "player"), true);
  assert.equal(isBystander("animal", "wolf", true), true);
  assert.equal(isBystander("passive", "villager", true), true);
  assert.equal(isBystander("hostile", "zombified_piglin", true), true);
});

// --- a pickaxe or shovel as the only weapon ---

import { toolVerdict, WEAPONS } from "../src/behaviors/stance";

test("a pickaxe is a weapon only when nothing made for fighting is in the pack", () => {
  assert.equal(bestWeapon(["stone_pickaxe"]), "stone_pickaxe");
  assert.equal(bestWeapon(["iron_pickaxe", "diamond_pickaxe", "dirt"]), "diamond_pickaxe");
  assert.equal(bestWeapon(["netherite_pickaxe", "wooden_sword"]), "wooden_sword");
  assert.equal(bestWeapon(["diamond_pickaxe", "wooden_axe"]), "wooden_axe");
  assert.equal(bestWeapon(["iron_pickaxe", "stone_shovel"]), "iron_pickaxe");
  assert.equal(bestWeapon(["wooden_hoe", "diamond_hoe"]), null, "a hoe does not beat a fist");
});

test("a tool does not stand in for a sword the sweep guard put away", () => {
  assert.equal(weaponFor(["iron_sword", "iron_pickaxe"], true), "wait");
  assert.equal(weaponFor(["iron_sword", "iron_pickaxe", "stone_axe"], true), "stone_axe");
  assert.equal(weaponFor(["iron_pickaxe"], true), "iron_pickaxe", "a pickaxe does not sweep");
});

test("a stone pickaxe fights one zombie only at good health, and a better one from lower", () => {
  const zombie = [mob("zombie", 3)];
  const stone = (health: number) => chooseStance(me({ weapon: "stone_pickaxe", health }), zombie, false).act;
  assert.equal(stone(20), "fight");
  assert.equal(stone(18), "fight");
  assert.equal(stone(16), "flee");
  assert.equal(chooseStance(me({ weapon: "iron_pickaxe", health: 16 }), zombie, false).act, "fight");
  assert.equal(chooseStance(me({ weapon: "wooden_pickaxe", health: 20 }), zombie, false).act, "flee", "8 seconds of a zombie is too long");
  assert.equal(chooseStance(me({ weapon: "diamond_pickaxe", health: 14 }), zombie, false).act, "fight");
});

test("a pickaxe says why it runs, in numbers a mind can read", () => {
  const s = chooseStance(me({ weapon: "stone_pickaxe", health: 14 }), [mob("zombie", 3)], false);
  assert.equal(s.act, "flee");
  assert.match(s.act === "flee" ? s.why : "", /zombie would take 6 s with a stone_pickaxe and cost about 7 health/);
});

test("a pickaxe is not asked again once the fight is under way, it carries on down to the retreat", () => {
  assert.equal(chooseStance(me({ weapon: "stone_pickaxe", health: 10 }), [mob("zombie", 3)], true).act, "fight");
  assert.equal(chooseStance(me({ weapon: "stone_pickaxe", health: 7 }), [mob("zombie", 3)], true).act, "flee");
});

test("a pickaxe runs from a crowd, even a pair, even when under way", () => {
  assert.equal(chooseStance(me({ weapon: "diamond_pickaxe" }), [mob("zombie", 3), mob("zombie", 4)], false).act, "flee");
  assert.equal(chooseStance(me({ weapon: "diamond_pickaxe" }), [mob("zombie", 3), mob("zombie", 4)], true).act, "flee");
  assert.equal(chooseStance(me({ weapon: "diamond_pickaxe" }), [mob("zombie", 3), mob("husk", 4), mob("spider", 5)], false).act, "flee");
});

test("a pickaxe still runs from a creeper and from the mobs that are never fought", () => {
  assert.equal(chooseStance(me({ weapon: "netherite_pickaxe" }), [mob("creeper", 6)], false).act, "flee");
  assert.equal(chooseStance(me({ weapon: "netherite_pickaxe" }), [mob("witch", 6)], false).act, "flee");
  assert.equal(chooseStance(me({ weapon: "netherite_pickaxe" }), [mob("enderman", 6)], false).act, "flee");
});

test("a pickaxe fights a lone skeleton only when the numbers allow", () => {
  const skel = [mob("skeleton", 5)];
  assert.equal(chooseStance(me({ weapon: "stone_pickaxe", health: 20 }), skel, false).act, "fight");
  assert.equal(chooseStance(me({ weapon: "stone_pickaxe", health: 15 }), skel, false).act, "flee");
  assert.equal(chooseStance(me({ weapon: "iron_pickaxe", health: 14 }), skel, false).act, "fight");
  assert.equal(chooseStance(me({ weapon: "iron_pickaxe", health: 13 }), skel, false).act, "flee", "the old skeleton floor still holds");
  assert.equal(chooseStance(me({ weapon: "diamond_pickaxe" }), [mob("skeleton", 5), mob("skeleton", -5)], false).act, "flee");
  assert.equal(chooseStance(me({ weapon: "diamond_pickaxe" }), [mob("pillager", 12)], false).act, "flee", "24 health of crossbow is too much for a pick");
});

test("armour makes a pickaxe fight cheaper", () => {
  const zombie = [mob("zombie", 3)];
  assert.equal(chooseStance(me({ weapon: "stone_pickaxe", health: 16 }), zombie, false).act, "flee");
  assert.equal(chooseStance(me({ weapon: "stone_pickaxe", health: 16, armour: 10 }), zombie, false).act, "fight");
});

test("a sword or axe is never asked: the gate leaves their stance as it was", () => {
  assert.equal(toolVerdict(me({ weapon: "wooden_sword", health: 12 }), mob("zombie", 3), 2, false), null);
  assert.equal(toolVerdict(me({ weapon: "wooden_axe", health: 12 }), mob("skeleton", 3), 1, false), null);
  assert.equal(chooseStance(me({ weapon: "wooden_sword", health: 12 }), [mob("zombie", 3), mob("zombie", 4)], false).act, "fight");
  assert.equal(chooseStance(me({ weapon: "wooden_axe", health: 14 }), [mob("skeleton", 5)], false).act, "fight");
  assert.equal(chooseStance(me({ weapon: "copper_sword", health: 12 }), [mob("zombie", 3)], false).act, "fight");
  assert.ok(WEAPONS.copper_sword && WEAPONS.copper_axe);
});

test("guarding is not gated: the ward is worth a worse fight", () => {
  assert.equal(guarding(me({ weapon: "wooden_pickaxe", health: 12 }), [mob("zombie", 3)]).act, "fight");
});
