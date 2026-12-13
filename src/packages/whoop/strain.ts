// The daily strain goal: Day Strain reaches 75% of the day's strain target.
// Pure rules only; see docs/adr/0007-whoop-strain-goal.md.

export const GOAL_SHARE = 0.75;
export const MAX_STRAIN = 21;

export type StrainTargetSource = "whoop_app" | "estimated";

export type StrainTarget = {
  value: number;
  source: StrainTargetSource;
  /** The recovery an estimate came from. */
  recoveryScore: number | null;
};

/**
 * WHOOP doesn't publish its target. This line runs through WHOOP's recovery
 * bands (red 0-33% light, yellow 34-66% moderate, green 67%+ high strain).
 */
export function estimateStrainTarget(recoveryScore: number): number {
  const raw = 6 + 0.11 * recoveryScore;
  return round1(Math.min(17, Math.max(6, raw)));
}

/** His number from the WHOOP app wins; otherwise an estimate from recovery. */
export function strainTarget(input: {
  userTarget: number | null;
  recoveryScore: number | null;
}): StrainTarget | null {
  if (input.userTarget !== null) {
    return {
      value: input.userTarget,
      source: "whoop_app",
      recoveryScore: null,
    };
  }
  if (input.recoveryScore === null) return null;
  return {
    value: estimateStrainTarget(input.recoveryScore),
    source: "estimated",
    recoveryScore: input.recoveryScore,
  };
}

/** The Day Strain that meets the goal, rounded up to WHOOP's one decimal. */
export function strainNeeded(target: number): number {
  // The epsilon keeps 0.75 × 12.4 = 9.300000000000001 at 9.3.
  return Math.ceil(GOAL_SHARE * target * 10 - 1e-9) / 10;
}

/** Compares Day Strain as WHOOP shows it (one decimal) with what's needed. */
export function strainGoalMet(strain: number, target: number): boolean {
  return round1(strain) >= strainNeeded(target);
}

/**
 * The day a cycle belongs to. A cycle starts when he falls asleep, and a
 * night's sleep counts toward the day it ends, so a cycle starting at 23:30
 * on the 13th is the 14th. Twelve hours after falling asleep is always on
 * the day he woke up.
 */
export function cycleDate(start: Date, timezoneOffset: string): string {
  const offsetMinutes = parseOffset(timezoneOffset);
  const local = new Date(start.getTime() + (offsetMinutes + 12 * 60) * 60_000);
  return local.toISOString().slice(0, 10);
}

/** The local date of an instant at a WHOOP offset such as "-05:00". */
export function dateAtOffset(at: Date, timezoneOffset: string): string {
  const local = new Date(at.getTime() + parseOffset(timezoneOffset) * 60_000);
  return local.toISOString().slice(0, 10);
}

/** "12.4", "12,4" or "12" as a strain target; null for anything else. */
export function parseStrainTarget(text: string): number | null {
  const match = /^\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*$/.exec(text);
  if (!match?.[1]) return null;
  const value = Number(match[1].replace(",", "."));
  if (!(value > 0 && value <= MAX_STRAIN)) return null;
  return round1(value);
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function parseOffset(offset: string): number {
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "-" ? -minutes : minutes;
}
