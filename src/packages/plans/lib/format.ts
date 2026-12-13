import type {
  DayPlan,
  PlanBlock,
  Shortfall,
  ShortfallReason,
  WeekPlan,
  WeekShortfall,
} from "../../planning/index.js";
import { addDays, clock, localDate } from "./dates.js";

const REASONS: Record<ShortfallReason, string> = {
  no_time: "no time left",
  energy: "needs more energy than you have today",
  avoided: "you're avoiding it today",
  no_window: "not possible on this day",
  no_day: "no allowed day left this week",
};

/** The day's plan as text, ending with the one next action. */
export function formatDay(
  plan: DayPlan,
  date: string,
  now: Date,
  timeZone: string
): string {
  const heading = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${date}T12:00:00Z`));

  const lines = plan.blocks.map((b) => {
    const span = `${clock(b.start, timeZone)}–${clock(b.end, timeZone)} ${b.label}`;
    if (localDate(b.start, timeZone) < date) {
      return `${span} (${b.kind === "sleep" ? "from last night" : "from yesterday"})`;
    }
    if (localDate(b.end, timeZone) > date) return `${span} (into tomorrow)`;
    return span;
  });

  const sections = [
    `Today, ${heading}`,
    lines.length > 0 ? lines.join("\n") : "Nothing is planned.",
  ];
  if (plan.shortfalls.length > 0) {
    sections.push(notPlanned(plan.shortfalls));
  }
  sections.push(
    nextAction(plan.blocks, now, timeZone) ?? "Nothing else is planned today."
  );
  return sections.join("\n\n");
}

/**
 * The week's plan as text: one section per day from today (or Monday, before
 * the week starts), then what couldn't be planned, then the next action.
 */
export function formatWeek(
  plan: WeekPlan,
  weekStart: string,
  now: Date,
  timeZone: string
): string {
  const today = localDate(now, timeZone);
  const weekEnd = addDays(weekStart, 6);
  const sections = [`Your week, ${span(weekStart, weekEnd)}`];
  for (let date = weekStart; date <= weekEnd; date = addDays(date, 1)) {
    if (date < today) continue;
    const lines = plan.blocks
      .filter((b) => localDate(b.start, timeZone) === date)
      .map(
        (b) =>
          `${clock(b.start, timeZone)}–${clock(b.end, timeZone)} ${b.label}`
      );
    sections.push(
      [
        dateLabel(date, { weekday: "long", day: "numeric" }),
        ...(lines.length > 0 ? lines : ["Nothing is planned."]),
      ].join("\n")
    );
  }
  if (plan.shortfalls.length > 0) sections.push(notPlanned(plan.shortfalls));

  const next = nextAction(plan.blocks, now, timeZone);
  const block = plan.blocks.find((b) => b.end > now);
  const onDay =
    block && block.start > now && localDate(block.start, timeZone) !== today
      ? ` on ${dateLabel(localDate(block.start, timeZone), { weekday: "long" })}`
      : "";
  sections.push(
    next
      ? `${next.slice(0, -1)}${onDay}.`
      : "Nothing else is planned this week."
  );
  return sections.join("\n\n");
}

function notPlanned(shortfalls: (Shortfall | WeekShortfall)[]): string {
  const missing = shortfalls.map((s) => {
    const sessions = "sessions" in s ? s.sessions : null;
    const amount =
      sessions !== null
        ? `${sessions} session${sessions === 1 ? "" : "s"}`
        : duration(s.wantedMinutes - s.plannedMinutes);
    const day =
      "date" in s && s.date !== null
        ? ` on ${dateLabel(s.date, { weekday: "long" })}`
        : "";
    return `${s.label}, ${amount}${day} (${REASONS[s.reason]})`;
  });
  return `Not planned: ${missing.join("; ")}`;
}

function nextAction(
  blocks: PlanBlock[],
  now: Date,
  timeZone: string
): string | null {
  const current = blocks.find((b) => b.start <= now && now < b.end);
  if (current)
    return `Now: ${current.label} until ${clock(current.end, timeZone)}.`;
  const next = blocks.find((b) => b.start > now);
  if (next) return `Next: ${next.label} at ${clock(next.start, timeZone)}.`;
  return null;
}

function dateLabel(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    ...options,
  }).format(new Date(`${date}T12:00:00Z`));
}

/** "14–20 December", or "28 December – 3 January" across a month. */
function span(from: string, to: string): string {
  const day = (d: string) => dateLabel(d, { day: "numeric" });
  const month = (d: string) => dateLabel(d, { month: "long" });
  if (month(from) === month(to)) return `${day(from)}–${day(to)} ${month(to)}`;
  return `${day(from)} ${month(from)} – ${day(to)} ${month(to)}`;
}

function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
