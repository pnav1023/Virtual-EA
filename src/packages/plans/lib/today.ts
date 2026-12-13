import {
  formatSettings,
  loadGoalConfig,
  type CurrentGoalConfig,
} from "../../goals/index.js";
import { dayRequests, planDay, type DayPlan } from "../../planning/index.js";
import type { Tx } from "../../store/index.js";
import { localDate } from "./dates.js";
import { formatDay } from "./format.js";
import {
  configVersions,
  nightInto,
  planForDay,
  saveRevision,
} from "./revisions.js";

/**
 * Today's plan as text. It comes from the week plan when the week is
 * planned. Otherwise the first time a day is asked for, it is planned from
 * now and stored as revision 1 of a day plan; after that the stored plan is
 * shown.
 */
export async function showToday(
  tx: Tx,
  userId: number,
  now: Date
): Promise<string> {
  const config = await loadGoalConfig(tx, userId);
  if (!config) return formatSettings(null);
  const timeZone = config.settings.timezone;
  const date = localDate(now, timeZone);
  const plan =
    (await planForDay(tx, userId, date, timeZone)) ??
    (await createDayPlan(tx, userId, config, date, now));
  return formatDay(plan, date, now, timeZone);
}

async function createDayPlan(
  tx: Tx,
  userId: number,
  config: CurrentGoalConfig,
  date: string,
  now: Date
): Promise<DayPlan> {
  const carriedIn = await nightInto(tx, userId, date, config.settings.timezone);
  const plan = planDay({
    date,
    now,
    settings: config.settings,
    templates: config.templates,
    requests: dayRequests(config.goals, config.templates),
    carriedIn,
  });
  await saveRevision(tx, {
    userId,
    kind: "day",
    startDate: date,
    plan,
    trigger: "today_command",
    actor: "assistant",
    inputs: {
      now: now.toISOString(),
      carriedIn: carriedIn?.id ?? null,
      configVersions: configVersions(config),
    },
  });
  return plan;
}
