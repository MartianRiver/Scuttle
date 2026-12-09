// `collect death`: walk to where the body died and pick up what lies there, whatever it is. The walk is go_to's; the sweep
// steps onto each stack in turn (a goal block-wide, not the pickup helper's "within a block", which stops just out of reach
// of a stack that lies a little off). What it gains is counted by the run (the pack before and after).
import type { Bot } from "mineflayer";
import { goals } from "mineflayer-pathfinder";
import { Vec3 } from "vec3";
import { setStatus } from "../lib/status";
import { deathAge, deathSite, dropsLeft } from "./death-site";
import { TaskError } from "./fail";
import { walkWithin } from "./walk";

const SPREAD = 6; // blocks from the spot that count as lying there
const TRIES = 3; // steps onto one stack
const STEP_MS = 6_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const stacksNear = (bot: Bot, at: Vec3, tries: Map<number, number>) =>
  Object.values(bot.entities)
    .filter((e) => e.name === "item" && e.isValid && e.position.distanceTo(at) <= SPREAD && (tries.get(e.id) ?? 0) < TRIES)
    .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));

export async function collectDeathDrops(bot: Bot, stopping: () => boolean, walk: () => Promise<void>): Promise<{ detail: string }> {
  const at = deathSite();
  if (!at) throw new Error("stale_handle");
  const spot = new Vec3(at.x, at.y, at.z);
  await walk();
  if (stopping()) throw new Error("stopped");
  await setStatus({ task: "picking up what it dropped" });
  const tries = new Map<number, number>();
  for (let next = stacksNear(bot, spot, tries)[0]; next && !stopping(); next = stacksNear(bot, spot, tries)[0]) {
    tries.set(next.id, (tries.get(next.id) ?? 0) + 1);
    const { x, y, z } = next.position;
    try {
      await walkWithin(bot, new goals.GoalBlock(Math.floor(x), Math.floor(y), Math.floor(z)), STEP_MS);
    } catch {
      // out of reach or a reflex took over; the next pass looks at stop and at what is still there
    }
    await sleep(500); // the pack takes it a moment after the body is on it
  }
  if (stopping()) throw new Error("stopped");
  const left = Object.values(bot.entities).filter((e) => e.name === "item" && e.isValid && e.position.distanceTo(spot) <= SPREAD).length;
  if (left > 0) throw new TaskError("stuck", "some of it is still lying there: the pack has no room, or it could not reach it");
  return { detail: `nothing more lies there; ${dropsLeft(deathAge())}` };
}
