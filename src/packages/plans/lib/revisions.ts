import type {
  PlanBlock,
  Shortfall,
  WeekShortfall,
} from "../../planning/index.js";
import { appendAudit, type Actor, type Tx } from "../../store/index.js";
import {
  appendPlanRevision,
  latestPlanRevision,
  type PlanKind,
} from "../../store/plans.js";
import { addDays, localDate } from "./dates.js";

/** Why a revision was made. */
export type PlanTrigger =
  "today_command" | "week_command" | "weekly_job" | "missed_report";

export type StoredPlan<S extends Shortfall = Shortfall> = {
  blocks: PlanBlock[];
  shortfalls: S[];
};

type StoredBlock = Omit<PlanBlock, "start" | "end"> & {
  start: string;
  end: string;
};

/** The latest revision's blocks and shortfalls, or null if the plan has none. */
export async function loadPlan<S extends Shortfall = Shortfall>(
  tx: Tx,
  userId: number,
  kind: PlanKind,
  startDate: string
): Promise<StoredPlan<S> | null> {
  const revision = await latestPlanRevision(tx, userId, kind, startDate);
  if (!revision) return null;
  // Blocks were produced by the scheduler before they were stored.
  return {
    blocks: (revision.blocks as StoredBlock[]).map((b) => ({
      ...b,
      start: new Date(b.start),
      end: new Date(b.end),
    })),
    shortfalls: revision.shortfalls as S[],
  };
}

/** Appends a revision with its audit row. */
export async function saveRevision(
  tx: Tx,
  r: {
    userId: number;
    kind: PlanKind;
    startDate: string;
    plan: StoredPlan<Shortfall | WeekShortfall>;
    trigger: PlanTrigger;
    actor: Actor;
    inputs: Record<string, unknown>;
  }
): Promise<void> {
  const { number } = await appendPlanRevision(tx, {
    userId: r.userId,
    kind: r.kind,
    startDate: r.startDate,
    trigger: r.trigger,
    actor: r.actor,
    blocks: r.plan.blocks,
    shortfalls: r.plan.shortfalls,
    inputs: r.inputs,
  });
  await appendAudit(tx, {
    userId: r.userId,
    actor: r.actor,
    action: "plan_revised",
    details: {
      [r.kind === "day" ? "date" : "week"]: r.startDate,
      revision: number,
      trigger: r.trigger,
      blocks: r.plan.blocks.length,
      shortfalls: r.plan.shortfalls.length,
    },
  });
}

/** The Monday of the week that contains `date`. */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/**
 * The plan in force for `date`: the week plan's blocks for that day when the
 * week is planned, else the day plan.
 */
export async function planForDay(
  tx: Tx,
  userId: number,
  date: string,
  timeZone: string
): Promise<StoredPlan | null> {
  const week = await loadPlan<WeekShortfall>(
    tx,
    userId,
    "week",
    mondayOf(date)
  );
  if (week) {
    return {
      blocks: week.blocks.filter(
        (b) =>
          localDate(b.start, timeZone) === date ||
          (localDate(b.start, timeZone) < date &&
            localDate(b.end, timeZone) === date)
      ),
      shortfalls: week.shortfalls.filter((s) => s.date === date),
    };
  }
  return loadPlan(tx, userId, "day", date);
}

/** Last night's Sleep from whichever plan holds the day before `date`. */
export async function nightInto(
  tx: Tx,
  userId: number,
  date: string,
  timeZone: string
): Promise<PlanBlock | null> {
  const before = await planForDay(tx, userId, addDays(date, -1), timeZone);
  return (
    before?.blocks.find(
      (b) =>
        b.kind === "sleep" &&
        localDate(b.start, timeZone) < date &&
        localDate(b.end, timeZone) === date
    ) ?? null
  );
}

export function configVersions(config: {
  settings: { version: number };
  goals: { key: string; version: number }[];
  templates: { key: string; version: number }[];
}) {
  return {
    settings: config.settings.version,
    goals: Object.fromEntries(config.goals.map((g) => [g.key, g.version])),
    templates: Object.fromEntries(
      config.templates.map((t) => [t.key, t.version])
    ),
  };
}
