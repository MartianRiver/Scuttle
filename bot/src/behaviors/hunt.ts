// `hunt {handle}`: walk to a farm animal, take the best weapon in the pack and swing until it is dead, then pick up what
// it dropped. The animal rule (behaviors/mob-plan.ts) is asked before the walk and again before every swing, so an animal
// that is named, led or walked into a pen meanwhile is let go. One animal a call.
import type { Bot } from "mineflayer";
import type { Entity } from "prismarine-entity";
import { goals } from "mineflayer-pathfinder";
import { Vec3 } from "vec3";
import { pickUp } from "../lib/collect";
import { mobState, reachTo } from "../lib/mobs";
import { stackFor } from "../lib/stacks";
import { setStatus } from "../lib/status";
import { TaskError } from "./fail";
import type { MineCtx } from "./mine";
import { huntRefusal, huntWeapon, isFarmDrop } from "./mob-plan";
import { bestWeapon, cooldownMs, POLICY } from "./stance";
import { walkWithin } from "./walk";

// a living entity's health slot; a mob stays in the list for a moment while it falls over
const goneOrDead = (bot: Bot, id: number): boolean => {
  const e = bot.entities[id];
  if (!e || (e as Entity & { isValid?: boolean }).isValid === false) return true;
  const at = bot.registry.entitiesByName[e.name ?? ""]?.metadataKeys?.indexOf("health") ?? -1;
  const hp = at >= 0 ? e.metadata?.[at] : undefined;
  return typeof hp === "number" && hp <= 0;
};

const LIVING = ["player", "animal", "passive", "mob", "hostile"];
// anything living but the target within the sweep of a sword
const sweepsOther = (bot: Bot, target: Entity): boolean =>
  Object.values(bot.entities).some((o) => o !== target && o !== bot.entity && LIVING.includes(o.type ?? "") && o.position.distanceTo(target.position) <= POLICY.sweepClear);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HUNT_MS = 45_000;
const CHASE_MS = 8_000;

// null when the animal may be hunted; the reason as the error otherwise
function mayHunt(bot: Bot, e: Entity): TaskError | null {
  const s = mobState(bot, e);
  const no = huntRefusal(e.name, s.read, s.enclosed);
  return no ? new TaskError(no.reason, no.detail) : null;
}

export async function hunt(bot: Bot, ctx: MineCtx, id: number): Promise<{ detail: string }> {
  const live = (): Entity => {
    const e = bot.entities[id];
    if (!e) throw new TaskError("stale_handle", "that animal has gone");
    return e;
  };
  const first = live();
  const no = mayHunt(bot, first);
  if (no) throw no;
  const kind = (first.name ?? "animal").replace(/_/g, " ");
  await setStatus({ task: `hunting a ${kind}` });

  let weapon: string | null = null;
  let last = first.position.clone();
  const end = Date.now() + HUNT_MS;
  let nextSwing = 0;
  let dead = false;
  while (Date.now() < end && !(dead = goneOrDead(bot, id))) {
    ctx.checkStop();
    const e = bot.entities[id]!;
    last = e.position.clone();
    const refused = mayHunt(bot, e);
    if (refused) throw refused;
    if (reachTo(bot, e) > POLICY.reach) {
      await walkWithin(bot, new goals.GoalNear(e.position.x, e.position.y, e.position.z, 1), CHASE_MS);
      continue;
    }
    if (Date.now() < nextSwing) {
      await sleep(50);
      continue;
    }
    // the weapon for this swing: a sword sweeps whatever stands beside the animal, so it is left in the pack then
    const wanted = huntWeapon(bot.inventory.items().map((i) => i.name), sweepsOther(bot, e), bestWeapon);
    const item = wanted ? stackFor(bot, wanted) : undefined;
    if (item) {
      if (item !== bot.heldItem) await bot.equip(item, "hand");
    } else if (bot.heldItem) await bot.unequip("hand");
    weapon = wanted;
    await bot.lookAt(new Vec3(e.position.x, e.position.y + (e.height ?? 1) * 0.6, e.position.z), true);
    ctx.checkStop();
    // looked at it for a moment: the rule holds now too, and so does the reach
    const now = bot.entities[id];
    if (!now) continue;
    const again = mayHunt(bot, now);
    if (again) throw again;
    if (reachTo(bot, now) <= POLICY.reach) bot.attack(now);
    nextSwing = Date.now() + cooldownMs(weapon);
  }
  if (!dead) throw new TaskError("stuck", `it could not bring down the ${kind} in time`);
  await pickUp(bot, last.offset(0, 0.5, 0), ctx.stopping, isFarmDrop);
  return { detail: `hunted a ${kind}` };
}
