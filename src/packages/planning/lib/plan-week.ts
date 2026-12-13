import type {
  ActivityTemplate,
  Goal,
  SpreadingRules,
} from "../../goals/index.js";
import { planDay } from "./plan-day.js";
import { dayRequests } from "./requests.js";
import { MINUTE, addDays, localDate, weekdayOf } from "./time.js";
import type {
  ActivityRequest,
  PlanBlock,
  WeekInput,
  WeekPlan,
  WeekShortfall,
} from "./types.js";

const NO_HINT: SpreadingRules = {
  days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  minRestDays: 0,
  maxPerDay: null,
  preferredTime: "any",
};

/**
 * Plans the rest of a Monday–Sunday week. Each weekly goal's sessions are
 * spread over its allowed days within its rest days and daily cap; each day
 * is then planned with planDay, and a session a day can't fit moves to a
 * later allowed day. Nothing is doubled up to catch up: what can't be placed
 * is a shortfall.
 */
export function planWeek(input: WeekInput): WeekPlan {
  const tz = input.settings.timezone;
  const dates = Array.from({ length: 7 }, (_, i) =>
    addDays(input.weekStart, i)
  );
  const today = localDate(input.now, tz);
  const firstDay = dates.find((d) => d >= today);
  const previous = input.previous ?? [];
  const missed = new Set(input.missed ?? []);
  const dateOf = (b: PlanBlock) => localDate(b.start, tz);

  const out = new Map<string, PlanBlock>();
  if (!firstDay) {
    for (const b of previous) out.set(b.id, b);
    return { blocks: sortBlocks([...out.values()]), shortfalls: [] };
  }
  for (const b of previous) if (dateOf(b) < firstDay) out.set(b.id, b);

  const shortfalls: WeekShortfall[] = [];
  const allocators = input.goals
    .filter((g) => g.status === "active" && g.period === "week")
    .sort((a, b) => a.priority - b.priority)
    .map((goal) =>
      allocate({
        goal,
        templates: input.templates,
        dates,
        firstDay,
        previous,
        now: input.now,
        missed,
        dateOf,
      })
    )
    .filter((a): a is Allocator => a !== null);
  for (const a of allocators) {
    if (a.unplaced > 0)
      shortfalls.push(a.shortfall(a.unplaced, "no_day", null));
  }

  const daily = dayRequests(input.goals, input.templates);
  let carried =
    input.carriedIn ??
    previous.find(
      (b) =>
        b.kind === "sleep" &&
        dateOf(b) < firstDay &&
        localDate(b.end, tz) >= firstDay
    ) ??
    null;

  for (const date of dates.filter((d) => d >= firstDay)) {
    const isToday = date === today;
    const day = planDay({
      date,
      now: input.now,
      settings: input.settings,
      templates: input.templates,
      requests: [...daily, ...allocators.flatMap((a) => a.requestsFor(date))],
      busy: input.busy,
      energy: isToday ? input.energy : null,
      avoid: isToday ? input.avoid : [],
      previous: previous.filter((b) => dateOf(b) === date),
      carriedIn: carried,
      missed: input.missed,
    });
    for (const b of day.blocks) out.set(b.id, b);
    for (const s of day.shortfalls) {
      const allocator = allocators.find(
        (a) => s.kind === "activity" && a.goal.key === s.goalKey
      );
      if (!allocator) {
        shortfalls.push({ ...s, date, sessions: null });
        continue;
      }
      // The session moves to a later allowed day, or is reported.
      if (!allocator.move(date)) {
        shortfalls.push(allocator.shortfall(1, s.reason, date));
      }
    }
    carried = day.blocks.find((b) => b.id === `sleep:${date}`) ?? null;
  }

  const blocks = sortBlocks([...out.values()]);
  for (const a of allocators) a.assertKept(blocks);
  return { blocks, shortfalls };
}

type Allocator = {
  goal: Goal;
  /** Sessions no allowed day could take. */
  unplaced: number;
  requestsFor(date: string): ActivityRequest[];
  /** Moves one session planned on `date` to a later allowed day. */
  move(date: string): boolean;
  shortfall(
    sessions: number,
    reason: WeekShortfall["reason"],
    date: string | null
  ): WeekShortfall;
  assertKept(blocks: PlanBlock[]): void;
};

/**
 * Decides which days get a session of a weekly goal. Sessions already done
 * this week count; upcoming days from the current revision are kept when
 * they still follow the rules; the rest are spread evenly, then fill the
 * earliest days that follow the rules.
 */
function allocate(opts: {
  goal: Goal;
  templates: ActivityTemplate[];
  dates: string[];
  firstDay: string;
  previous: PlanBlock[];
  now: Date;
  missed: Set<string>;
  dateOf: (b: PlanBlock) => string;
}): Allocator | null {
  const { goal, dates, firstDay, dateOf } = opts;
  if (goal.measure === "quantity" || goal.direction !== "at_least") return null;
  const approved = goal.templates.filter((k) =>
    opts.templates.some((t) => t.key === k)
  );
  const first = opts.templates.find((t) => t.key === approved[0]);
  if (!first) return null;

  const rules = goal.spreading?.rules ?? NO_HINT;
  const allowed = dates.filter((d) => rules.days.includes(weekdayOf(d)));
  const totalSessions =
    goal.measure === "sessions"
      ? goal.target
      : Math.max(1, Math.ceil(goal.target / first.durationMinutes));
  const sessionMinutes =
    goal.measure === "time" ? roundUp5(goal.target / totalSessions) : null;
  // Without a cap, a day never holds more than its even share of the week.
  const cap =
    rules.maxPerDay ??
    Math.max(1, Math.ceil(totalSessions / Math.max(1, allowed.length)));

  const ours = (b: PlanBlock) =>
    b.kind === "activity" && b.goalKey === goal.key;
  const sessionsOf = (blocks: PlanBlock[]) =>
    new Set(blocks.map((b) => `${dateOf(b)} ${b.id.replace(/#\d+$/, "")}`))
      .size;
  const started = opts.previous.filter((b) => ours(b) && b.start < opts.now);
  const done = started.filter((b) => !opts.missed.has(b.id));
  const counts = new Map<string, number>();
  for (const key of new Set(
    done.map((b) => `${dateOf(b)} ${b.id.replace(/#\d+$/, "")}`)
  )) {
    const date = key.split(" ")[0]!;
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  const doneDates = new Set(counts.keys());

  let remaining: number;
  let minutes = sessionMinutes;
  if (goal.measure === "sessions") {
    remaining = Math.max(0, goal.target - sessionsOf(done));
  } else {
    const doneMinutes = done.reduce(
      (sum, b) => sum + (b.end.getTime() - b.start.getTime()) / MINUTE,
      0
    );
    const left = Math.max(0, goal.target - doneMinutes);
    remaining = left > 0 ? Math.ceil(left / sessionMinutes!) : 0;
    minutes = remaining > 0 ? roundUp5(left / remaining) : sessionMinutes;
  }

  const eligible = allowed.filter((d) => d >= firstDay);
  const index = (d: string) => dates.indexOf(d);
  const fits = (date: string) => {
    if (!eligible.includes(date) || (counts.get(date) ?? 0) >= cap)
      return false;
    if (rules.minRestDays === 0) return true;
    return [...counts.entries()].every(
      ([other, n]) =>
        n === 0 ||
        other === date ||
        Math.abs(index(other) - index(date)) > rules.minRestDays
    );
  };
  const add = (date: string) => counts.set(date, (counts.get(date) ?? 0) + 1);
  const remove = (date: string) =>
    counts.set(date, (counts.get(date) ?? 1) - 1);

  let placed = 0;
  const upcoming = opts.previous.filter((b) => ours(b) && b.start >= opts.now);
  for (const key of new Set(
    upcoming.map((b) => `${dateOf(b)} ${b.id.replace(/#\d+$/, "")}`)
  )) {
    const date = key.split(" ")[0]!;
    if (placed < remaining && fits(date)) {
      add(date);
      placed++;
    }
  }

  const need = remaining - placed;
  if (need > 0) {
    const free = eligible.filter(fits);
    const layouts = [centred(free, need), endpoints(free, need)];
    let laidOut = false;
    for (const layout of layouts) {
      if (!layout) continue;
      const taken: string[] = [];
      for (const d of layout) {
        if (!fits(d)) break;
        add(d);
        taken.push(d);
      }
      if (taken.length === need) {
        placed += need;
        laidOut = true;
        break;
      }
      taken.forEach(remove);
    }
    for (let pass = 0; !laidOut && pass < cap && placed < remaining; pass++) {
      for (const d of eligible) {
        if (placed < remaining && fits(d)) {
          add(d);
          placed++;
        }
      }
    }
  }

  const planned = (date: string) =>
    (counts.get(date) ?? 0) - (doneDates.has(date) ? countDone(date) : 0);
  const countDone = (date: string) =>
    new Set(
      done
        .filter((b) => dateOf(b) === date)
        .map((b) => b.id.replace(/#\d+$/, ""))
    ).size;
  const startedOn = (date: string) =>
    new Set(
      started
        .filter((b) => dateOf(b) === date)
        .map((b) => b.id.replace(/#\d+$/, ""))
    ).size;

  return {
    goal,
    unplaced: remaining - placed,
    requestsFor(date) {
      return Array.from({ length: Math.max(0, planned(date)) }, (_, i) => ({
        id: `${goal.key}:${startedOn(date) + i + 1}`,
        goalKey: goal.key,
        label: goal.label,
        templates: approved,
        minutes,
        priority: goal.priority,
        preferredTime: rules.preferredTime,
      }));
    },
    move(date) {
      remove(date);
      const later = eligible.find((d) => d > date && fits(d));
      if (!later) return false;
      add(later);
      return true;
    },
    shortfall(sessions, reason, date) {
      return {
        kind: "activity",
        key: approved[0]!,
        goalKey: goal.key,
        label: goal.label,
        wantedMinutes: (minutes ?? first.durationMinutes) * sessions,
        plannedMinutes: 0,
        reason,
        date,
        sessions: goal.measure === "sessions" ? sessions : null,
      };
    },
    assertKept(blocks) {
      const perDay = new Map<string, Set<string>>();
      for (const b of blocks.filter(ours)) {
        const set = perDay.get(dateOf(b)) ?? new Set();
        set.add(b.id.replace(/#\d+$/, ""));
        perDay.set(dateOf(b), set);
      }
      const days = [...perDay.keys()].filter((d) => d >= firstDay);
      for (const d of days) {
        const n = perDay.get(d)!.size - startedOn(d) + countDone(d);
        if (n > cap || !rules.days.includes(weekdayOf(d))) {
          throw new Error(
            `Invalid week plan: ${goal.key} breaks its rules on ${d}`
          );
        }
      }
    },
  };
}

/** n days from the middle of n equal stretches of `days`. */
function centred(days: string[], n: number): string[] | null {
  if (n > days.length) return null;
  return Array.from(
    { length: n },
    (_, k) => days[Math.floor(((k + 0.5) * days.length) / n)]!
  );
}

/** n days spread from the first to the last of `days`. */
function endpoints(days: string[], n: number): string[] | null {
  if (n > days.length || n < 2) return null;
  return Array.from(
    { length: n },
    (_, k) => days[Math.round((k * (days.length - 1)) / (n - 1))]!
  );
}

function roundUp5(minutes: number): number {
  return Math.ceil(minutes / 5) * 5;
}

function sortBlocks(blocks: PlanBlock[]): PlanBlock[] {
  return blocks.sort(
    (a, b) => a.start.getTime() - b.start.getTime() || a.id.localeCompare(b.id)
  );
}
