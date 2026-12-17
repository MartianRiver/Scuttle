// Setting the crafting table down for a craft. Beside the body when there is room; when there is none (a 1-wide stair,
// where nothing may go on the last way out) a niche is cut in the rock beside it and the table goes in that, so the stair
// stays open. The cut goes through the dig door like any other, the table through the place door; niche-plan.ts picks the cell.
import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import { pickUp } from "../lib/collect";
import { nameAtOf, worldOf } from "../lib/gate";
import { check, type Op } from "../lib/policy";
import { breakBlock, cellOf } from "./dig-down";
import { TaskError } from "./fail";
import { missingTool } from "./harvest";
import type { MineCtx } from "./mine";
import { planNiche } from "./niche-plan";
import { put, setDown } from "./put";

const vec = (p: { x: number; y: number; z: number }): Vec3 => new Vec3(p.x, p.y, p.z);

// Throws what `put` throws, except that no_room is first tried as a niche; its own no_room says so in words.
export async function setTableDown(bot: Bot, ctx: MineCtx): Promise<Vec3> {
  try {
    return (await put(bot, ctx, "crafting_table", { word: "here" })).at;
  } catch (err) {
    if (!(err instanceof TaskError) || err.reason !== "no_room") throw err;
    return cutNiche(bot, ctx);
  }
}

async function cutNiche(bot: Bot, ctx: MineCtx): Promise<Vec3> {
  const feet = cellOf(bot);
  const job = `niche@${Date.now()}`;
  const at = nameAtOf(bot);
  const plan = planNiche(
    feet,
    at,
    (p) => bot.blockAt(vec(p))?.boundingBox === "block",
    (cell) => {
      const op: Op = { kind: "dig", pos: cell, job };
      const v = check(op, worldOf(bot, op), { stand: feet });
      return v.ok ? null : v.detail;
    }
  );
  if (!plan.ok) throw new TaskError("no_room", plan.detail);
  const need = missingTool(bot, at(plan.cell) ?? "stone");
  if (need) throw new TaskError("no_room", `no room to set the table down here, and it needs ${need} to cut a niche for it`);

  await breakBlock(bot, ctx, plan.cell, true, job, { stand: feet });
  await pickUp(bot, vec(plan.cell).offset(0.5, 0.5, 0.5), ctx.stopping, () => true);
  ctx.checkStop();
  if (!/^(air|cave_air|void_air)$/.test(at(plan.cell) ?? "")) throw new TaskError("stuck", "it could not cut the niche");
  await setDown(bot, "crafting_table", { cell: plan.cell, ref: { x: plan.cell.x, y: plan.cell.y - 1, z: plan.cell.z }, face: { x: 0, y: 1, z: 0 } }, job);
  return vec(plan.cell);
}
