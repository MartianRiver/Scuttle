// Dusk, read from the body: the `dusk` event once a day, status's time to night, and the stop that ends an open-ground job
// when night is near. Bedtime (bedtime.ts) walks an idle body home at night; this only ever talks to the mind and ends
// jobs, so the two do not fight: an order from the mind wins over both, as ever.
import type { Bot } from "mineflayer";
import { logger } from "../lib/logger";
import { isOverworld, isUnderground } from "../senses/observe";
import { DuskWatch, duskNear, nightWords, STOPPED_AT_DUSK } from "./dusk-plan";
import { requestStop, type TaskResult } from "./task";

const log = logger("dusk");
const TICK_MS = 1000;

const clock = (bot: Bot): number | null => (isOverworld(bot) && typeof bot.time?.timeOfDay === "number" ? bot.time.timeOfDay : null);

// time to night in words, or undefined away from the overworld
export function nightIn(bot: Bot): string | undefined {
  const t = clock(bot);
  return t === null ? undefined : nightWords(t);
}

// a field job may not start: dusk or night, and the body is on the surface
export function duskBlocks(bot: Bot): boolean {
  const t = clock(bot);
  return t !== null && duskNear(t) && Boolean(bot.entity) && !isUnderground(bot);
}

// the `dusk {in}` event, once per day
export function watchDusk(bot: Bot, emit: (event: string, fields: Record<string, unknown>) => void): () => void {
  const watch = new DuskWatch();
  const timer = setInterval(() => {
    const t = clock(bot);
    if (t === null || !bot.entity) return;
    const words = watch.check(t, !isUnderground(bot), bot.isSleeping);
    if (words) {
      log.info("dusk", { in: words });
      emit("dusk", { in: words });
    }
  }, TICK_MS);
  return () => clearInterval(timer);
}

// Runs a field job so that dusk ends it: stopped, and the stop comes back as a finish with words (like the 64-step cap and
// a full pack), keeping what it gained. Underground it is left alone, however long it takes.
export async function endAtDusk(bot: Bot, work: () => Promise<TaskResult>): Promise<TaskResult> {
  let fired = false;
  const timer = setInterval(() => {
    if (fired || !bot.entity) return;
    const t = clock(bot);
    if (t === null || !duskNear(t) || isUnderground(bot)) return;
    fired = true;
    log.info("dusk ends the job", { in: nightWords(t) });
    requestStop(bot);
    bot.pathfinder.setGoal(null);
  }, TICK_MS);
  try {
    const r = await work();
    if (fired && !r.ok && r.reason === "stopped") return { ok: true, got: r.got, detail: STOPPED_AT_DUSK };
    return r;
  } finally {
    clearInterval(timer);
  }
}
