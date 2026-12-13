import {
  formatSettings,
  loadGoalConfig,
  type CurrentGoalConfig,
} from "../../goals/index.js";
import {
  planDay,
  type DayPlan,
  type PlanBlock,
  type Shortfall,
} from "../../planning/index.js";
import { appendAudit, type Actor, type Tx } from "../../store/index.js";
import {
  appendPlanRevision,
  latestPlanRevision,
  type StoredPlanRevision,
} from "../../store/plans.js";
import { addDays, localDate } from "./dates.js";
import { formatDay } from "./format.js";
import { dayRequests } from "./requests.js";

/** Why a revision was made. */
export type PlanTrigger = "today_command";

/**
 * Today's plan as text. The first time a day is asked for, it is planned
 * from now and stored as revision 1; after that the stored plan is shown.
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
  const stored = await latestPlanRevision(tx, userId, "day", date);
  const plan = stored
    ? decode(stored)
    : await createDayPlan(tx, userId, config, date, now);
  return formatDay(plan, date, now, timeZone);
}

async function createDayPlan(
  tx: Tx,
  userId: number,
  config: CurrentGoalConfig,
  date: string,
  now: Date
): Promise<DayPlan> {
  const timeZone = config.settings.timezone;
  const yesterday = await latestPlanRevision(
    tx,
    userId,
    "day",
    addDays(date, -1)
  );
  const carriedIn =
    (yesterday ? decode(yesterday).blocks : []).find(
      (b) => b.kind === "sleep" && localDate(b.end, timeZone) === date
    ) ?? null;

  const plan = planDay({
    date,
    now,
    settings: config.settings,
    templates: config.templates,
    requests: dayRequests(config),
    carriedIn,
  });
  await saveRevision(tx, {
    userId,
    date,
    plan,
    trigger: "today_command",
    actor: "assistant",
    inputs: {
      now: now.toISOString(),
      carriedIn: carriedIn?.id ?? null,
      configVersions: {
        settings: config.settings.version,
        goals: Object.fromEntries(config.goals.map((g) => [g.key, g.version])),
        templates: Object.fromEntries(
          config.templates.map((t) => [t.key, t.version])
        ),
      },
    },
  });
  return plan;
}

async function saveRevision(
  tx: Tx,
  r: {
    userId: number;
    date: string;
    plan: DayPlan;
    trigger: PlanTrigger;
    actor: Actor;
    inputs: Record<string, unknown>;
  }
): Promise<void> {
  const { number } = await appendPlanRevision(tx, {
    userId: r.userId,
    kind: "day",
    startDate: r.date,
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
      date: r.date,
      revision: number,
      trigger: r.trigger,
      blocks: r.plan.blocks.length,
      shortfalls: r.plan.shortfalls.length,
    },
  });
}

type StoredBlock = Omit<PlanBlock, "start" | "end"> & {
  start: string;
  end: string;
};

// Blocks were produced by planDay before they were stored.
function decode(revision: StoredPlanRevision): DayPlan {
  return {
    blocks: (revision.blocks as StoredBlock[]).map((b) => ({
      ...b,
      start: new Date(b.start),
      end: new Date(b.end),
    })),
    shortfalls: revision.shortfalls as Shortfall[],
  };
}
