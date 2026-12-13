import type { WeekShortfall, PlanBlock } from "../../planning/index.js";
import type { Tx } from "../../store/index.js";
import { addDays, localDate } from "./dates.js";
import { loadPlan, mondayOf } from "./revisions.js";

/**
 * The blocks that start after `now` in the latest revisions of this week's
 * and next week's plans, in time order. A Sleep that runs from one week into
 * the next appears once.
 */
export async function upcomingBlocks(
  tx: Tx,
  userId: number,
  now: Date,
  timeZone: string
): Promise<PlanBlock[]> {
  const thisWeek = mondayOf(localDate(now, timeZone));
  const byId = new Map<string, PlanBlock>();
  for (const weekStart of [thisWeek, addDays(thisWeek, 7)]) {
    const plan = await loadPlan<WeekShortfall>(tx, userId, "week", weekStart);
    for (const b of plan?.blocks ?? []) {
      if (b.start.getTime() > now.getTime()) byId.set(b.id, b);
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.start.getTime() - b.start.getTime()
  );
}
