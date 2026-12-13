import type { Weekday } from "../../goals/index.js";

export const MINUTE = 60_000;
/** Blocks start on a 15-minute grid, which is a local quarter hour in every real time zone. */
export const STEP = 15 * MINUTE;

export function ceilToStep(ms: number): number {
  return Math.ceil(ms / STEP) * STEP;
}

export function floorToStep(ms: number): number {
  return Math.floor(ms / STEP) * STEP;
}

export function roundToStep(ms: number): number {
  return Math.round(ms / STEP) * STEP;
}

/** "HH:MM" to minutes after midnight. */
export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const WEEKDAY_BY_UTC_DAY: Weekday[] = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
];

export function weekdayOf(date: string): Weekday {
  return WEEKDAY_BY_UTC_DAY[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
}

/** The local calendar date (YYYY-MM-DD) at `instant` in `timeZone`. */
export function localDate(instant: number | Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** The instant when the wall clock in `timeZone` reads `time` on `date`. */
export function zonedInstant(
  date: string,
  time: string,
  timeZone: string
): number {
  const [y, mo, d] = date.split("-").map(Number);
  const wall = Date.UTC(y!, mo! - 1, d!) + toMinutes(time) * MINUTE;
  // Two passes settle the offset, also on days when it changes.
  let instant = wall - offsetAt(wall, timeZone);
  instant = wall - offsetAt(instant, timeZone);
  return instant;
}

/** How far the wall clock in `timeZone` is ahead of UTC at `instant`. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, Number(p.value)])
  ) as Record<string, number>;
  const wall = Date.UTC(
    parts.year!,
    parts.month! - 1,
    parts.day!,
    parts.hour!,
    parts.minute!
  );
  return wall - floorToMinute(instant);
}

function floorToMinute(ms: number): number {
  return Math.floor(ms / MINUTE) * MINUTE;
}
