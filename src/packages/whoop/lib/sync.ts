import type { TelegramClient } from "../../messaging/index.js";
import {
  appendAudit,
  claimJobRun,
  ensureUser,
  inTransaction,
  recordOutboundMessage,
  type Db,
  type Tx,
} from "../../store/index.js";
import {
  claimStrainQuestion,
  expireWhoopAccessToken,
  getStrainDay,
  getWhoopConnection,
  listObservations,
  recordStrainEvaluation,
  upsertObservation,
  type Observation,
} from "../../store/whoop.js";
import {
  cycleDate,
  dateAtOffset,
  estimateStrainTarget,
  strainGoalMet,
  strainTarget,
} from "../strain.js";
import { recoveryScore, todayLine } from "./progress.js";
import { whoopAccessToken } from "./tokens.js";
import {
  WhoopAuthError,
  type WhoopClient,
  type WhoopCycle,
  type WhoopRecovery,
  type WhoopWorkout,
} from "./types.js";

export type WhoopSyncDeps = {
  db: Db;
  whoop: WhoopClient;
  telegram: TelegramClient;
  telegramUserId: number;
};

export type WhoopSyncOutcome =
  "not_connected" | "needs_reconnect" | "not_due" | "token_rejected" | "synced";

const SYNC_EVERY_MINUTES = 30;
// Two days covers today's cycle and yesterday's, which is evaluated once it ends.
const WINDOW_MS = 48 * 60 * 60_000;
// Don't ask about a cycle he's no longer wearing the strap for.
const ASK_WITHIN_MS = 36 * 60 * 60_000;

const LOST_TEXT =
  "I've lost access to WHOOP, so I can't read your strain or workouts. Planning doesn't depend on it. Send /whoop to connect it again.";

/**
 * Reads WHOOP every 30 minutes: cycles (Day Strain), their recoveries and
 * workouts, stored as observations keyed by WHOOP's IDs. Then it evaluates
 * finished days against the strain goal and, once today's recovery is
 * scored, asks him once for the target the WHOOP app shows.
 */
export async function runWhoopSync(
  deps: WhoopSyncDeps,
  now: Date
): Promise<WhoopSyncOutcome> {
  const { db } = deps;
  const userId = await ensureUser(db, deps.telegramUserId);
  const connection = await getWhoopConnection(db, userId);
  if (!connection) return "not_connected";
  if (connection.status === "needs_reconnect") return "needs_reconnect";
  if (!(await claimJobRun(db, userId, "whoop_sync", slotKey(now)))) {
    return "not_due";
  }

  const access = await whoopAccessToken(db, deps.whoop, userId, now);
  if (access.kind === "not_connected") return "not_connected";
  if (access.kind === "needs_reconnect") {
    if (access.justLost) await notify(deps, userId, LOST_TEXT, "whoop_lost");
    return "needs_reconnect";
  }

  let fetched;
  try {
    fetched = await fetchWindow(db, userId, deps.whoop, access.token, now);
  } catch (error) {
    if (!(error instanceof WhoopAuthError)) throw error;
    // Refresh on the next run; if that fails too, he's asked to reconnect.
    await expireWhoopAccessToken(db, userId, now);
    return "token_rejected";
  }

  await inTransaction(db, (tx) => store(tx, userId, fetched, now));
  await askForTarget(deps, userId, fetched, now);
  return "synced";
}

type Fetched = {
  cycles: WhoopCycle[];
  recoveries: WhoopRecovery[];
  workouts: WhoopWorkout[];
};

async function fetchWindow(
  db: Db,
  userId: number,
  whoop: WhoopClient,
  token: string,
  now: Date
): Promise<Fetched> {
  const since = new Date(now.getTime() - WINDOW_MS);
  const cycles = await whoop.listCycles(token, since);
  // A scored recovery doesn't change, so it's fetched until it is scored.
  const scored = new Set(
    (
      await listObservations(db, userId, {
        source: "whoop",
        metric: "recovery",
        externalIds: cycles.map((c) => c.id),
      })
    )
      .filter((o) => o.details.scoreState === "SCORED")
      .map((o) => o.externalId)
  );
  const recoveries: WhoopRecovery[] = [];
  for (const cycle of cycles.filter((c) => !scored.has(c.id))) {
    const recovery = await whoop.getCycleRecovery(token, cycle.id);
    if (recovery) recoveries.push(recovery);
  }
  const earliest = Math.min(
    since.getTime(),
    ...cycles.map((c) => c.start.getTime())
  );
  const workouts = await whoop.listWorkouts(token, new Date(earliest));
  return { cycles, recoveries, workouts };
}

async function store(
  tx: Tx,
  userId: number,
  { cycles, recoveries, workouts }: Fetched,
  now: Date
): Promise<void> {
  const added = { cycles: 0, workouts: 0 };
  for (const c of cycles) {
    if (await upsertObservation(tx, userId, cycleObservation(c), now)) {
      added.cycles++;
    }
  }
  for (const r of recoveries) {
    const cycle = cycles.find((c) => c.id === r.cycleId);
    if (!cycle) continue;
    await upsertObservation(tx, userId, recoveryObservation(r, cycle), now);
  }
  for (const w of workouts) {
    const o = workoutObservation(w, cycles);
    if (await upsertObservation(tx, userId, o, now)) added.workouts++;
  }
  if (added.cycles + added.workouts > 0) {
    await appendAudit(tx, {
      userId,
      actor: "system",
      action: "whoop_synced",
      details: added,
    });
  }

  for (const c of cycles) {
    if (c.end === null || c.scoreState !== "SCORED" || c.strain === null) {
      continue;
    }
    await evaluate(tx, userId, c, c.strain, now);
  }
}

/** Records a finished day's result once, with the target in force then. */
async function evaluate(
  tx: Tx,
  userId: number,
  cycle: WhoopCycle,
  strain: number,
  now: Date
): Promise<void> {
  const day = {
    localDate: cycleDate(cycle.start, cycle.timezoneOffset),
    cycleId: cycle.id,
  };
  const stored = await getStrainDay(tx, userId, day.localDate);
  if (stored?.evaluatedAt) return;
  const target = strainTarget({
    userTarget: stored?.userTarget ?? null,
    recoveryScore: await recoveryScore(tx, userId, cycle.id),
  });
  const met = target ? strainGoalMet(strain, target.value) : null;
  const recorded = await recordStrainEvaluation(
    tx,
    userId,
    day,
    {
      strain,
      target: target?.value ?? null,
      targetSource: target?.source ?? null,
      met,
    },
    now
  );
  if (!recorded) return;
  await appendAudit(tx, {
    userId,
    actor: "system",
    action: "strain_goal_evaluated",
    details: {
      date: day.localDate,
      cycleId: cycle.id,
      strain,
      target: target?.value ?? null,
      targetSource: target?.source ?? null,
      met,
    },
  });
}

/** Once today's recovery is scored, asks for the WHOOP app's target, once. */
async function askForTarget(
  deps: WhoopSyncDeps,
  userId: number,
  { cycles }: Fetched,
  now: Date
): Promise<void> {
  const current = cycles.find((c) => c.end === null);
  if (!current || now.getTime() - current.start.getTime() > ASK_WITHIN_MS) {
    return;
  }
  const day = {
    localDate: cycleDate(current.start, current.timezoneOffset),
    cycleId: current.id,
  };

  await inTransaction(deps.db, async (tx) => {
    const score = await recoveryScore(tx, userId, current.id);
    if (score === null) return;
    const stored = await getStrainDay(tx, userId, day.localDate);
    if (stored?.askedAt || stored?.userTarget != null) return;
    if (!(await claimStrainQuestion(tx, userId, day, now))) return;
    const estimate = estimateStrainTarget(score);
    const text = [
      `WHOOP has scored your recovery: ${Math.round(score)}%.`,
      `What strain target does the WHOOP app show for today? Reply with the number, like 12.4.`,
      `Until you do, I'll use an estimated target of ${estimate.toFixed(1)}. ${todayLine(
        { strain: current.strain },
        { value: estimate, source: "estimated", recoveryScore: score }
      )}`,
    ].join("\n\n");
    await deps.telegram.sendMessage(deps.telegramUserId, text);
    await recordOutboundMessage(tx, {
      userId,
      chatId: deps.telegramUserId,
      text,
      actor: "assistant",
      kind: "strain_target_question",
      details: { date: day.localDate, cycleId: day.cycleId },
    });
  });
}

async function notify(
  deps: WhoopSyncDeps,
  userId: number,
  text: string,
  kind: string
): Promise<void> {
  await inTransaction(deps.db, async (tx) => {
    await deps.telegram.sendMessage(deps.telegramUserId, text);
    await recordOutboundMessage(tx, {
      userId,
      chatId: deps.telegramUserId,
      text,
      actor: "assistant",
      kind,
    });
  });
}

function cycleObservation(c: WhoopCycle): Observation {
  return {
    metric: "day_strain",
    source: "whoop",
    externalId: c.id,
    localDate: cycleDate(c.start, c.timezoneOffset),
    value: c.strain,
    unit: "strain",
    startedAt: c.start,
    endedAt: c.end,
    details: {
      scoreState: c.scoreState,
      kilojoule: c.kilojoule,
      timezoneOffset: c.timezoneOffset,
    },
  };
}

function recoveryObservation(r: WhoopRecovery, cycle: WhoopCycle): Observation {
  return {
    metric: "recovery",
    source: "whoop",
    // WHOOP has one recovery per cycle and identifies it by the cycle.
    externalId: r.cycleId,
    localDate: cycleDate(cycle.start, cycle.timezoneOffset),
    value: r.recoveryScore,
    unit: "percent",
    startedAt: cycle.start,
    endedAt: null,
    details: {
      scoreState: r.scoreState,
      sleepId: r.sleepId,
      userCalibrating: r.userCalibrating,
      restingHeartRate: r.restingHeartRate,
      hrvRmssdMilli: r.hrvRmssdMilli,
    },
  };
}

function workoutObservation(
  w: WhoopWorkout,
  cycles: WhoopCycle[]
): Observation {
  // A workout belongs to the WHOOP day it happened in.
  const cycle = cycles.find(
    (c) => c.start <= w.start && (c.end === null || w.start < c.end)
  );
  return {
    metric: "workout",
    source: "whoop",
    externalId: w.id,
    localDate: cycle
      ? cycleDate(cycle.start, cycle.timezoneOffset)
      : dateAtOffset(w.start, w.timezoneOffset),
    value: w.strain,
    unit: "strain",
    startedAt: w.start,
    endedAt: w.end,
    details: {
      sportName: w.sportName,
      scoreState: w.scoreState,
      kilojoule: w.kilojoule,
      averageHeartRate: w.averageHeartRate,
      maxHeartRate: w.maxHeartRate,
      distanceMeter: w.distanceMeter,
      timezoneOffset: w.timezoneOffset,
    },
  };
}

/** The half-hour this run belongs to, in UTC, e.g. "2026-12-14T09:30". */
function slotKey(now: Date): string {
  const minutes = now.getUTCMinutes() < SYNC_EVERY_MINUTES ? "00" : "30";
  return `${now.toISOString().slice(0, 13)}:${minutes}`;
}
