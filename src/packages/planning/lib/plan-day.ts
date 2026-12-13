import type { ActivityTemplate, EnergyLevel, Meal } from "../../goals/index.js";
import {
  MINUTE,
  STEP,
  addDays,
  ceilToStep,
  floorToStep,
  roundToStep,
  toMinutes,
  weekdayOf,
  zonedInstant,
} from "./time.js";
import type {
  ActivityRequest,
  DayInput,
  DayPlan,
  Interval,
  PlanBlock,
  Shortfall,
  ShortfallReason,
} from "./types.js";
import { assertValid } from "./validate.js";

/** With no sleep window, Sleep is centred on this local time. */
const DEFAULT_SLEEP_MIDPOINT = "03:00";
/** The last meal ideally starts this long before Sleep. */
const LAST_MEAL_BEFORE_SLEEP = 180 * MINUTE;
/** Sleep starts at most this far from its preferred time, so it stays a night. */
const MAX_SLEEP_SHIFT = 6 * 60 * MINUTE;

type Span = { start: number; end: number };

/**
 * Plans one local day across all 24 hours: Sleep, meals and the requested
 * activities, around fixed busy times. Deterministic: the same input always
 * gives the same plan. What doesn't fit is reported as a shortfall; nothing is
 * planned below its minimum.
 */
export function planDay(input: DayInput): DayPlan {
  const { date, settings } = input;
  const tz = settings.timezone;
  const transition = settings.transitionMinutes * MINUTE;
  const now = input.now.getTime();
  const dayStart = zonedInstant(date, "00:00", tz);
  const earliest = Math.max(ceilToStep(now), dayStart);
  const missed = new Set(input.missed ?? []);
  const previous = input.previous ?? [];

  const timeline = new Timeline(transition);
  for (const b of input.busy ?? []) timeline.add(toSpan(b));

  // Last night's Sleep and every block that has started stay exactly as
  // they are.
  const fixed: PlanBlock[] = [];
  const addFixed = (b: PlanBlock) => {
    if (fixed.some((f) => f.id === b.id)) return;
    fixed.push(b);
    timeline.add(toSpan(b));
  };
  const lastNight =
    input.carriedIn ??
    previous.find((b) => b.kind === "sleep" && b.start.getTime() < dayStart) ??
    null;
  if (lastNight) addFixed(lastNight);
  for (const b of previous) if (b.start.getTime() < now) addFixed(b);
  const upcoming = previous.filter((b) => b.start.getTime() >= now);
  const usedIds = new Set(fixed.map((b) => b.id));
  const newId = (base: string) => {
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}~${n}`;
    usedIds.add(id);
    return id;
  };
  const startedWith = (base: string) => fixed.filter((b) => isPart(b, base));

  const wake = lastNight
    ? lastNight.end.getTime()
    : defaultNight(date, settings).end;
  const awakeFrom = Math.max(earliest, ceilToStep(wake + transition));
  const night = defaultNight(addDays(date, 1), settings);
  const sleepId = `sleep:${date}`;
  const tonight = () =>
    [...fixed, ...placed].find((b) => b.id === sleepId) ?? null;
  const bed = () => tonight()?.start.getTime() ?? night.start;

  const placed: PlanBlock[] = [];
  const shortfalls: Shortfall[] = [];
  const items: Item[] = [];

  // Tonight's Sleep: never split, never under its minimum, and a night
  // rather than a nap.
  const sleep = settings.sleep;
  if (!tonight()) {
    const range = {
      start: night.start - MAX_SLEEP_SHIFT,
      end: night.start + MAX_SLEEP_SHIFT + sleep.durationMinutes * MINUTE,
    };
    const allowed = night.window ? intersect(range, night.window) : range;
    const shape = {
      id: sleepId,
      kind: "sleep",
      key: "sleep",
      label: "Sleep",
      goalKey: null,
    } as const;
    const prev = upcoming.find((b) => b.id === sleepId);
    items.push({
      protected: true,
      previous: prev ? [prev] : [],
      canKeep: ([span]) =>
        span!.end - span!.start >= sleep.minimumMinutes * MINUTE &&
        span!.start >= awakeFrom &&
        within(span!, allowed),
      search: () => {
        const span = findSlot({
          timeline,
          durations: durationsFor(sleep.durationMinutes, sleep.minimumMinutes),
          from: Math.max(awakeFrom, allowed?.start ?? awakeFrom),
          lastStart: night.start + MAX_SLEEP_SHIFT,
          preferred: prev?.start.getTime() ?? night.start,
          within: allowed,
        });
        return span ? [{ ...shape, span }] : null;
      },
      shortfall: () => ({
        kind: "sleep",
        key: "sleep",
        goalKey: null,
        label: "Sleep",
        wantedMinutes: sleep.durationMinutes,
        plannedMinutes: 0,
        reason: "no_time",
      }),
    });
  }

  // Meals, in order, each as close as it can be to an even spread over the
  // waking day. A meal is left out once the next one's time has come, so a
  // late start never stacks meals.
  const mealBlock = (i: number) => {
    const key = settings.meals[i]?.key;
    return [...fixed, ...placed].find(
      (b) => b.kind === "meal" && b.key === key && !missed.has(b.id)
    );
  };
  settings.meals.forEach((meal, i) => {
    const base = `meal:${meal.key}:${date}`;
    const started = startedWith(base);
    if (started.some((b) => !missed.has(b.id))) return;
    const prev = upcoming.find((b) => isPart(b, base));
    const id = prev?.id ?? newId(base);
    const window = mealWindow(meal, date, tz);
    items.push({
      protected: true,
      previous: prev ? [prev] : [],
      canKeep: ([span]) =>
        span!.end - span!.start >= meal.minimumMinutes * MINUTE &&
        span!.start >= awakeFrom &&
        span!.end <= bed() &&
        (!window || within(span!, window)),
      search: () => {
        const ideals = mealIdeals(
          settings.meals.length,
          wake + transition,
          bed()
        );
        const before = range(i).reverse().map(mealBlock).find(Boolean);
        const after = range(settings.meals.length)
          .slice(i + 1)
          .map(mealBlock)
          .find(Boolean);
        const from = Math.max(
          awakeFrom,
          before?.end.getTime() ?? awakeFrom,
          window?.start ?? awakeFrom
        );
        const lastStart =
          (after?.start.getTime() ?? ideals[i + 1] ?? bed()) - STEP;
        if (from > lastStart) return "skip";
        const span = findSlot({
          timeline,
          durations: durationsFor(meal.durationMinutes, meal.minimumMinutes),
          from,
          lastStart,
          preferred:
            prev?.start.getTime() ?? (started.length ? from : ideals[i]!),
          within: window,
        });
        return span
          ? [
              {
                id,
                kind: "meal",
                key: meal.key,
                label: meal.label,
                goalKey: null,
                span,
              },
            ]
          : null;
      },
      shortfall: () => ({
        kind: "meal",
        key: meal.key,
        goalKey: null,
        label: meal.label,
        wantedMinutes: meal.durationMinutes,
        plannedMinutes: 0,
        reason: "no_time",
      }),
    });
  });

  // Activities, highest priority first, each in the first approved
  // alternative that today allows and that fits.
  const awake = (): Span => ({ start: awakeFrom, end: bed() });
  const energy = ENERGY_RANK[input.energy ?? "high"];
  const avoid = new Set(input.avoid ?? []);
  const weekday = weekdayOf(date);
  const templateWindows = (template: ActivityTemplate): Span[] =>
    template.windows.length
      ? template.windows
          .filter((w) => w.days.includes(weekday))
          .map((w) => ({
            start: zonedInstant(date, w.start, tz),
            end: zonedInstant(date, w.end, tz),
          }))
      : [{ start: dayStart, end: Number.MAX_SAFE_INTEGER }];
  const exclusion = (template: ActivityTemplate): ShortfallReason | null =>
    avoid.has(template.key)
      ? "avoided"
      : ENERGY_RANK[template.energy] > energy
        ? "energy"
        : templateWindows(template).length === 0
          ? "no_window"
          : null;
  const slotsFor = (
    template: ActivityTemplate,
    minutes: number,
    splittable: boolean,
    preferredTime: ActivityRequest["preferredTime"]
  ) =>
    findActivitySlots({
      timeline,
      minutes,
      minimum: template.minimumMinutes,
      splittable,
      windows: templateWindows(template)
        .map((w) => intersect(w, awake()))
        .filter(isSpan),
      preferred: preferredPart(preferredTime, date, tz, awake()),
    });
  const templateOf = (key: string) =>
    input.templates.find((t) => t.key === key);

  const requests = [...input.requests].sort((a, b) => a.priority - b.priority);
  for (const request of requests) {
    const base = `${request.id}@${date}`;
    const prevChunks = upcoming.filter((b) => isPart(b, base));
    const activityShortfall = (
      wantedMinutes: number,
      reason: ShortfallReason
    ): Shortfall => ({
      kind: "activity",
      key: request.templates[0] ?? request.goalKey,
      goalKey: request.goalKey,
      label: request.label,
      wantedMinutes,
      plannedMinutes: 0,
      reason,
    });
    const shape = (template: ActivityTemplate, id: string) =>
      ({
        id,
        kind: "activity",
        key: template.key,
        label: template.label,
        goalKey: request.goalKey,
      }) as const;

    // Already under way: only its remaining pieces are planned, as they are.
    if (startedWith(base).some((b) => !missed.has(b.id))) {
      for (const chunk of prevChunks) {
        const template = templateOf(chunk.key);
        const minutes = (chunk.end.getTime() - chunk.start.getTime()) / MINUTE;
        items.push({
          protected: false,
          previous: [chunk],
          canKeep: () => !!template && !exclusion(template),
          search: () => {
            if (!template || exclusion(template)) return null;
            const spans = slotsFor(
              template,
              minutes,
              false,
              request.preferredTime
            );
            return spans
              ? [{ ...shape(template, chunk.id), span: spans[0]! }]
              : null;
          },
          shortfall: () => activityShortfall(minutes, "no_time"),
        });
      }
      continue;
    }

    const id = prevChunks[0]?.id.replace(/#\d+$/, "") ?? newId(base);
    const keptTemplate = prevChunks[0] && templateOf(prevChunks[0].key);
    let reason: ShortfallReason | null = null;
    let anyAllowed = false;
    items.push({
      protected: false,
      previous: prevChunks,
      canKeep: (spans) =>
        !!keptTemplate &&
        request.templates.includes(keptTemplate.key) &&
        !exclusion(keptTemplate) &&
        spans.every(
          (s) =>
            s.start >= awakeFrom &&
            s.end <= bed() &&
            templateWindows(keptTemplate).some((w) => within(s, w))
        ),
      search: () => {
        for (const key of request.templates) {
          const template = templateOf(key);
          if (!template) continue;
          const excluded = exclusion(template);
          if (excluded) {
            reason ??= excluded;
            continue;
          }
          anyAllowed = true;
          const minutes = Math.max(
            request.minutes ?? template.durationMinutes,
            template.minimumMinutes
          );
          const spans = slotsFor(
            template,
            minutes,
            template.splittable,
            request.preferredTime
          );
          if (spans) {
            return spans.map((span, n) => ({
              ...shape(template, n === 0 ? id : `${id}#${n + 1}`),
              span,
            }));
          }
        }
        return null;
      },
      shortfall: () =>
        activityShortfall(
          request.minutes ??
            templateOf(request.templates[0] ?? "")?.durationMinutes ??
            0,
          anyAllowed ? "no_time" : (reason ?? "no_time")
        ),
    });
  }

  // First keep every upcoming block that is still valid where it is, so a
  // replan moves as little as possible. Then place the rest in priority
  // order. If Sleep or a meal can't fit, kept activities give up their time.
  const kept = new Map<Item, PlanBlock[]>();
  const put = (blocks: PlanBlock[]) => {
    for (const b of blocks) timeline.add(toSpan(b));
    placed.push(...blocks);
  };
  const release = (blocks: PlanBlock[]) => {
    for (const b of blocks) {
      timeline.remove(toSpan(b));
      placed.splice(placed.indexOf(b), 1);
    }
  };
  for (const item of items) {
    const spans = item.previous.map(toSpan);
    if (
      spans.length > 0 &&
      item.canKeep(spans) &&
      spans.every((s) => timeline.fits(s))
    ) {
      kept.set(item, item.previous);
      put(item.previous);
    }
  }
  for (const item of items) {
    if (kept.has(item)) continue;
    let result = item.search();
    if (result === null && item.protected) {
      for (const [other, blocks] of kept) {
        if (other.protected) continue;
        release(blocks);
        kept.delete(other);
      }
      result = item.search();
    }
    if (result === "skip") continue;
    if (result === null) {
      shortfalls.push(item.shortfall());
      continue;
    }
    put(
      result.map(({ span, ...shape }) => ({
        ...shape,
        start: new Date(span.start),
        end: new Date(span.end),
      }))
    );
  }

  const plan = {
    blocks: [...fixed, ...placed].sort(
      (a, b) =>
        a.start.getTime() - b.start.getTime() || a.id.localeCompare(b.id)
    ),
    shortfalls,
  };
  assertValid(input, plan);
  return plan;
}

type Placement = Omit<PlanBlock, "start" | "end"> & { span: Span };

/** One thing to plan: Sleep, a meal, or an activity request. */
type Item = {
  protected: boolean;
  /** Its upcoming blocks in the current revision. */
  previous: PlanBlock[];
  /** Whether the previous blocks are still allowed where they are. */
  canKeep(spans: Span[]): boolean;
  /** null: it doesn't fit; "skip": it is no longer due today. */
  search(): Placement[] | null | "skip";
  shortfall(): Shortfall;
};

function isPart(block: PlanBlock, base: string): boolean {
  return (
    block.id === base ||
    (block.id.startsWith(base) && /^[~#]/.test(block.id.slice(base.length)))
  );
}

function within(span: Span, outer: Span | null): boolean {
  return !outer || (span.start >= outer.start && span.end <= outer.end);
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

const ENERGY_RANK: Record<EnergyLevel, number> = { low: 0, normal: 1, high: 2 };

const PARTS_OF_DAY = {
  morning: ["00:00", "12:00"],
  afternoon: ["12:00", "17:00"],
  evening: ["17:00", "24:00"],
} as const;

function preferredPart(
  time: ActivityRequest["preferredTime"],
  date: string,
  tz: string,
  awake: Span
): Span | null {
  if (time === "any") return null;
  const [start, end] = PARTS_OF_DAY[time];
  return intersect(
    {
      start: zonedInstant(date, start, tz),
      end:
        end === "24:00"
          ? zonedInstant(addDays(date, 1), "00:00", tz)
          : zonedInstant(date, end, tz),
    },
    awake
  );
}

/**
 * The earliest slot for an activity, starting in the preferred part of the
 * day if possible. A splittable activity that doesn't fit whole is tried as
 * two pieces, each at least its minimum.
 */
function findActivitySlots(opts: {
  timeline: Timeline;
  minutes: number;
  minimum: number;
  splittable: boolean;
  windows: Span[];
  preferred: Span | null;
}): Span[] | null {
  const { timeline, windows, preferred } = opts;
  const earliest = (minutes: number, fence: Timeline = timeline) => {
    const tries: ((Span & { lastStart?: number }) | null)[] = preferred
      ? [...windows.map((w) => intersectStarts(w, preferred)), ...windows]
      : windows;
    for (const w of tries) {
      if (!w) continue;
      const span = findSlot({
        timeline: fence,
        durations: [minutes * MINUTE],
        from: w.start,
        lastStart: w.lastStart ?? w.end - minutes * MINUTE,
        preferred: w.start,
        within: { start: w.start, end: w.end },
      });
      if (span) return span;
    }
    return null;
  };

  const whole = earliest(opts.minutes);
  if (whole) return [whole];
  if (!opts.splittable) return null;
  for (
    let first = opts.minutes - opts.minimum;
    first >= opts.minimum;
    first -= 5
  ) {
    const a = earliest(first);
    if (!a) continue;
    const b = earliest(opts.minutes - first, timeline.with(a));
    if (b) return [a, b].sort((x, y) => x.start - y.start);
  }
  return null;
}

/** A window whose blocks must start inside `part` but may run past its end. */
function intersectStarts(
  w: Span,
  part: Span
): (Span & { lastStart: number }) | null {
  const start = Math.max(w.start, part.start);
  if (start >= Math.min(w.end, part.end)) return null;
  return { start, end: w.end, lastStart: part.end - STEP };
}

function intersect(a: Span, b: Span): Span | null {
  const span = {
    start: Math.max(a.start, b.start),
    end: Math.min(a.end, b.end),
  };
  return span.start < span.end ? span : null;
}

function isSpan(s: Span | null): s is Span {
  return s !== null;
}

/**
 * The preferred Sleep for the night that ends on `morningDate`: centred on the
 * middle of the sleep window, or on 03:00 without one.
 */
function defaultNight(
  morningDate: string,
  settings: DayInput["settings"]
): Span & { window: Span | null } {
  const tz = settings.timezone;
  const { window, durationMinutes } = settings.sleep;
  const midpoint = window
    ? minutesToTime(
        (toMinutes(window.start) +
          ((toMinutes(window.end) - toMinutes(window.start) + 1440) % 1440) /
            2) %
          1440
      )
    : DEFAULT_SLEEP_MIDPOINT;
  // A midpoint after noon falls on the evening before the morning.
  const center = zonedInstant(
    toMinutes(midpoint) < 720 ? morningDate : addDays(morningDate, -1),
    midpoint,
    tz
  );
  const start = roundToStep(center - (durationMinutes * MINUTE) / 2);
  let span: Span | null = null;
  if (window) {
    let ws = zonedInstant(morningDate, window.start, tz);
    if (ws > center)
      ws = zonedInstant(addDays(morningDate, -1), window.start, tz);
    let we = zonedInstant(addDays(morningDate, -1), window.end, tz);
    if (we < center) we = zonedInstant(morningDate, window.end, tz);
    span = { start: ws, end: we };
  }
  return { start, end: start + durationMinutes * MINUTE, window: span };
}

function mealWindow(meal: Meal, date: string, tz: string): Span | null {
  if (!meal.window) return null;
  return {
    start: zonedInstant(date, meal.window.start, tz),
    end: zonedInstant(date, meal.window.end, tz),
  };
}

/** Even targets from just after waking to a few hours before Sleep. */
function mealIdeals(count: number, from: number, bed: number): number[] {
  const first = ceilToStep(from);
  const last = Math.max(first, floorToStep(bed - LAST_MEAL_BEFORE_SLEEP));
  if (count === 1) return [floorToStep((first + last) / 2)];
  return Array.from({ length: count }, (_, i) =>
    floorToStep(first + ((last - first) * i) / (count - 1))
  );
}

/** The planned length first, then shorter in 15-minute steps, never below the minimum. */
function durationsFor(planned: number, minimum: number): number[] {
  const out: number[] = [];
  for (let d = planned; d > minimum; d -= 15) out.push(d * MINUTE);
  out.push(minimum * MINUTE);
  return out;
}

/**
 * The free slot whose start is closest to `preferred` (the earlier on a tie),
 * at the longest of `durations` that fits anywhere.
 */
function findSlot(opts: {
  timeline: Timeline;
  durations: number[];
  from: number;
  lastStart: number;
  preferred: number;
  within?: Span | null;
}): Span | null {
  const starts: number[] = [];
  for (let s = ceilToStep(opts.from); s <= opts.lastStart; s += STEP) {
    starts.push(s);
  }
  starts.sort(
    (a, b) =>
      Math.abs(a - opts.preferred) - Math.abs(b - opts.preferred) || a - b
  );
  for (const d of opts.durations) {
    for (const start of starts) {
      const span = { start, end: start + d };
      if (
        opts.within &&
        (span.start < opts.within.start || span.end > opts.within.end)
      ) {
        continue;
      }
      if (opts.timeline.fits(span)) return span;
    }
  }
  return null;
}

/** Taken time, with the transition gap kept around everything in it. */
class Timeline {
  private readonly taken: Span[] = [];
  constructor(private readonly gap: number) {}

  add(span: Span): void {
    this.taken.push(span);
  }

  remove(span: Span): void {
    const i = this.taken.findIndex(
      (t) => t.start === span.start && t.end === span.end
    );
    if (i >= 0) this.taken.splice(i, 1);
  }

  /** A copy with `span` taken too. */
  with(span: Span): Timeline {
    const copy = new Timeline(this.gap);
    copy.taken.push(...this.taken, span);
    return copy;
  }

  fits(span: Span): boolean {
    return this.taken.every(
      (t) => span.end + this.gap <= t.start || t.end + this.gap <= span.start
    );
  }
}

function toSpan(i: Interval): Span {
  return { start: i.start.getTime(), end: i.end.getTime() };
}

function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
