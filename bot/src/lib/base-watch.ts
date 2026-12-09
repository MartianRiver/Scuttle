// Looks at the made base now and then and drops what has gone missing from the world (lib/base.ts pruneBase), with a log line.
import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import { pruneBase } from "./base";
import { logger } from "./logger";

const log = logger("base");
const EVERY_MS = 15_000;

// one pass (make_base reads the world itself and rewrites the base, so it needs no check of its own)
function checkBase(bot: Bot): void {
  if (!bot.entity) return;
  const found = pruneBase((p) => bot.blockAt(new Vec3(p.x, p.y, p.z), false)?.name ?? null);
  for (const what of found) log.info("base entry", { what });
}

export function watchBase(bot: Bot): () => void {
  const timer = setInterval(() => checkBase(bot), EVERY_MS);
  return () => clearInterval(timer);
}
