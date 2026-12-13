import {
  formatSettings,
  loadGoalConfig,
  type CurrentGoalConfig,
} from "../../goals/index.js";
import {
  planWeek,
  type PlanBlock,
  type WeekPlan,
  type WeekShortfall,
} from "../../planning/index.js";
import type { Actor, Tx } from "../../store/index.js";
import { addDays, localDate } from "./dates.js";
import { formatWeek } from "./format.js";
import {
  configVersions,
  loadPlan,
  mondayOf,
  nightInto,
  saveRevision,
  type PlanTrigger,
} from "./revisions.js";

/** This week's plan as text, planning the rest of the week if it has no plan. */
export async function showWeek(
  tx: Tx,
  userId: number,
  now: Date
): Promise<string> {
  const config = await loadGoalConfig(tx, userId);
  if (!config) return formatSettings(null);
  const timeZone = config.settings.timezone;
  const weekStart = mondayOf(localDate(now, timeZone));
  const plan =
    (await loadPlan<WeekShortfall>(tx, userId, "week", weekStart)) ??
    (await createWeekPlan(tx, userId, config, weekStart, now, "week_command"));
  return formatWeek(plan, weekStart, now, timeZone);
}

/**
 * Plans next Monday to Sunday (the Sunday-night plan) and returns it as
 * text, or null before settings exist.
 */
export async function planNextWeek(
  tx: Tx,
  userId: number,
  now: Date
): Promise<string | null> {
  const config = await loadGoalConfig(tx, userId);
  if (!config) return null;
  const timeZone = config.settings.timezone;
  const weekStart = addDays(mondayOf(localDate(now, timeZone)), 7);
  const plan = await createWeekPlan(
    tx,
    userId,
    config,
    weekStart,
    now,
    "weekly_job"
  );
  return formatWeek(plan, weekStart, now, timeZone);
}

/**
 * Replans the rest of the current week from its latest revision: elapsed
 * time stays as it was, missed blocks are respread within the rules, and
 * the result is a new revision whose parent is the one it replaces. Returns
 * false when the week has no plan yet.
 */
export async function replanWeek(
  tx: Tx,
  opts: {
    userId: number;
    now: Date;
    trigger: PlanTrigger;
    actor: Actor;
    missed?: string[];
  }
): Promise<boolean> {
  const config = await loadGoalConfig(tx, opts.userId);
  if (!config) return false;
  const weekStart = mondayOf(localDate(opts.now, config.settings.timezone));
  const current = await loadPlan<WeekShortfall>(
    tx,
    opts.userId,
    "week",
    weekStart
  );
  if (!current) return false;
  const plan = planWeek({
    weekStart,
    now: opts.now,
    settings: config.settings,
    templates: config.templates,
    goals: config.goals,
    previous: current.blocks,
    missed: opts.missed,
  });
  await saveRevision(tx, {
    userId: opts.userId,
    kind: "week",
    startDate: weekStart,
    plan,
    trigger: opts.trigger,
    actor: opts.actor,
    inputs: {
      now: opts.now.toISOString(),
      missed: opts.missed ?? [],
      configVersions: configVersions(config),
    },
  });
  return true;
}

async function createWeekPlan(
  tx: Tx,
  userId: number,
  config: CurrentGoalConfig,
  weekStart: string,
  now: Date,
  trigger: PlanTrigger
): Promise<WeekPlan> {
  const timeZone = config.settings.timezone;
  const today = localDate(now, timeZone);
  const firstDay = today > weekStart ? today : weekStart;
  // Days already planned one at a time this week keep their plans.
  const previous: PlanBlock[] = [];
  for (
    let date = weekStart;
    date <= today && date < addDays(weekStart, 7);
    date = addDays(date, 1)
  ) {
    const day = await loadPlan(tx, userId, "day", date);
    previous.push(
      ...(day?.blocks ?? []).filter(
        (b) => localDate(b.start, timeZone) === date
      )
    );
  }
  const carriedIn = await nightInto(tx, userId, firstDay, timeZone);

  const plan = planWeek({
    weekStart,
    now,
    settings: config.settings,
    templates: config.templates,
    goals: config.goals,
    previous,
    carriedIn,
  });
  await saveRevision(tx, {
    userId,
    kind: "week",
    startDate: weekStart,
    plan,
    trigger,
    actor: "assistant",
    inputs: {
      now: now.toISOString(),
      carriedIn: carriedIn?.id ?? null,
      configVersions: configVersions(config),
    },
  });
  return plan;
}
