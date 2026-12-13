import type {
  DayPlan,
  PlanBlock,
  ShortfallReason,
} from "../../planning/index.js";
import { clock, localDate } from "./dates.js";

const REASONS: Record<ShortfallReason, string> = {
  no_time: "no time left",
  energy: "needs more energy than you have today",
  avoided: "you're avoiding it today",
  no_window: "not possible on this day",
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
    const missing = plan.shortfalls.map(
      (s) =>
        `${s.label}, ${duration(s.wantedMinutes - s.plannedMinutes)} (${REASONS[s.reason]})`
    );
    sections.push(`Not planned: ${missing.join("; ")}`);
  }
  sections.push(nextAction(plan.blocks, now, timeZone));
  return sections.join("\n\n");
}

function nextAction(blocks: PlanBlock[], now: Date, timeZone: string): string {
  const current = blocks.find((b) => b.start <= now && now < b.end);
  if (current)
    return `Now: ${current.label} until ${clock(current.end, timeZone)}.`;
  const next = blocks.find((b) => b.start > now);
  if (next) return `Next: ${next.label} at ${clock(next.start, timeZone)}.`;
  return "Nothing else is planned today.";
}

function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
