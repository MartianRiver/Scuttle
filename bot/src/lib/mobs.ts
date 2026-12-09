// The live half of the animal rule (behaviors/mob-plan.ts): reads one animal's slots and surroundings off the client.
import type { Bot } from "mineflayer";
import type { Entity } from "prismarine-entity";
import { enclosureAt } from "./enclosure";
import { hooks, nameAtOf } from "./gate";
import { readMob, type MobRead } from "../behaviors/mob-plan";

// how far from an animal a made block still makes it penned: a pen up to nine across is seen from its middle
export const PEN_REACH = 4;

export interface MobState {
  read: MobRead | null;
  enclosed: boolean;
}

// A lead shows as the client's `vehicle` on a mob that is not a passenger of anything else (mineflayer reads the attach
// packet, which is the leash one, as riding)
export function mobState(bot: Bot, e: Entity): MobState {
  const keys = bot.registry.entitiesByName[e.name ?? ""]?.metadataKeys;
  const leashed = e.type !== "player" && Boolean((e as Entity & { vehicle?: unknown }).vehicle);
  const feet = { x: Math.floor(e.position.x), y: Math.floor(e.position.y), z: Math.floor(e.position.z) };
  const enc = enclosureAt(feet, nameAtOf(bot), hooks.isOwn, PEN_REACH);
  return { read: readMob(e.metadata as unknown[] | undefined, keys, leashed), enclosed: enc.enclosed };
}

// eye to the nearest point of the animal's box
export function reachTo(bot: Bot, e: Entity): number {
  const eye = bot.entity.position.offset(0, 1.62, 0);
  const half = (e.width ?? 0.9) / 2;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const dx = eye.x - clamp(eye.x, e.position.x - half, e.position.x + half);
  const dy = eye.y - clamp(eye.y, e.position.y, e.position.y + (e.height ?? 1.3));
  const dz = eye.z - clamp(eye.z, e.position.z - half, e.position.z + half);
  return Math.hypot(dx, dy, dz);
}
