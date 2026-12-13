import type { Tx } from "../../store/index.js";
import {
  getStrainDay,
  getWhoopConnection,
  latestEvaluatedStrainDay,
  latestObservation,
  listObservations,
  type StoredObservation,
  type StrainDay,
} from "../../store/whoop.js";
import {
  GOAL_SHARE,
  round1,
  strainGoalMet,
  strainNeeded,
  strainTarget,
  type StrainTarget,
} from "../strain.js";

/** The WHOOP cycle in progress: today's Day Strain so far. */
export type OpenDay = {
  localDate: string;
  cycleId: string;
  strain: number | null;
  timezoneOffset: string;
  syncedAt: Date;
};

export async function openDay(tx: Tx, userId: number): Promise<OpenDay | null> {
  const latest = await latestObservation(tx, userId, "whoop", "day_strain");
  if (!latest || latest.endedAt !== null) return null;
  return {
    localDate: latest.localDate,
    cycleId: latest.externalId,
    strain: latest.value,
    timezoneOffset: String(latest.details.timezoneOffset ?? "+00:00"),
    syncedAt: latest.updatedAt,
  };
}

export async function recoveryScore(
  tx: Tx,
  userId: number,
  cycleId: string
): Promise<number | null> {
  const [recovery] = await listObservations(tx, userId, {
    source: "whoop",
    metric: "recovery",
    externalIds: [cycleId],
  });
  return recovery?.details.scoreState === "SCORED"
    ? (recovery.value ?? null)
    : null;
}

export async function targetFor(
  tx: Tx,
  userId: number,
  day: { localDate: string; cycleId: string }
): Promise<StrainTarget | null> {
  const stored = await getStrainDay(tx, userId, day.localDate);
  return strainTarget({
    userTarget: stored?.userTarget ?? null,
    recoveryScore: await recoveryScore(tx, userId, day.cycleId),
  });
}

/**
 * The strain goal as text: today's Day Strain against what's needed, today's
 * WHOOP workouts and the last finished day. Null if WHOOP was never connected.
 */
export async function strainProgress(
  tx: Tx,
  userId: number
): Promise<string | null> {
  const connection = await getWhoopConnection(tx, userId);
  if (!connection) return null;

  const lines: string[] = [];
  if (connection.status === "needs_reconnect") {
    lines.push("WHOOP is disconnected. Send /whoop to connect it again.");
  }
  const day = await openDay(tx, userId);
  if (!day) {
    lines.push("WHOOP strain: no data for today yet.");
  } else {
    const target = await targetFor(tx, userId, day);
    lines.push(
      `${todayLine(day, target)} Updated ${clockAt(day.syncedAt, day.timezoneOffset)}.`
    );
    const workouts = await listObservations(tx, userId, {
      source: "whoop",
      metric: "workout",
      localDates: [day.localDate],
    });
    if (workouts.length > 0) {
      lines.push(`Workouts: ${workouts.map(workoutText).join("; ")}`);
    }
  }
  const before = day?.localDate ?? "9999-12-31";
  const last = await latestEvaluatedStrainDay(tx, userId, before);
  if (last) lines.push(finishedDayLine(last));
  return lines.join("\n");
}

export function todayLine(
  day: { strain: number | null },
  target: StrainTarget | null
): string {
  const strain = round1(day.strain ?? 0).toFixed(1);
  if (!target) {
    return `WHOOP strain: ${strain} so far. No target yet: WHOOP hasn't scored your recovery.`;
  }
  const needed = strainNeeded(target.value);
  const status = strainGoalMet(day.strain ?? 0, target.value)
    ? "goal met"
    : `${needed.toFixed(1)} needed`;
  return `WHOOP strain: ${strain} so far, ${status} (${percent()} of ${targetText(target)}).`;
}

export function targetText(target: StrainTarget): string {
  const value = target.value.toFixed(1);
  if (target.source === "whoop_app") {
    return `today's target ${value} from the WHOOP app`;
  }
  return `an estimated target of ${value}, from ${Math.round(target.recoveryScore ?? 0)}% recovery`;
}

function finishedDayLine(day: StrainDay): string {
  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
  }).format(new Date(`${day.localDate}T12:00:00Z`));
  const strain = round1(day.strain ?? 0).toFixed(1);
  if (day.target === null) {
    return `${label}: strain ${strain}, no target (recovery wasn't scored).`;
  }
  const kind = day.targetSource === "estimated" ? "estimated target" : "target";
  const result = day.met ? "goal met" : "goal not met";
  return `${label}: strain ${strain} of ${strainNeeded(day.target).toFixed(1)} needed (${kind} ${day.target.toFixed(1)}), ${result}.`;
}

function workoutText(w: StoredObservation): string {
  const offset = String(w.details.timezoneOffset ?? "+00:00");
  const span =
    w.startedAt && w.endedAt
      ? ` ${clockAt(w.startedAt, offset)}–${clockAt(w.endedAt, offset)}`
      : "";
  const strain =
    w.value === null ? "" : `, strain ${round1(w.value).toFixed(1)}`;
  const sport = String(w.details.sportName ?? "workout").replace(/[-_]/g, " ");
  return `${sport.charAt(0).toUpperCase()}${sport.slice(1)}${span}${strain}`;
}

function percent(): string {
  return `${Math.round(GOAL_SHARE * 100)}%`;
}

/** HH:MM at a WHOOP offset such as "-05:00". */
export function clockAt(at: Date, timezoneOffset: string): string {
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(timezoneOffset);
  const minutes = match
    ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
    : 0;
  return new Date(at.getTime() + minutes * 60_000).toISOString().slice(11, 16);
}
