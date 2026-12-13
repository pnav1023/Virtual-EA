import type { ActivityTemplate, Goal, Settings } from "../../goals/index.js";
import type {
  ActivityRequest,
  DayInput,
  DayPlan,
  PlanBlock,
} from "../index.js";

// Shaped like his real setup: in India, no fixed bedtime, 8 h of sleep that is
// never planned shorter, the default meals with no windows.
export const TIMEZONE = "Asia/Kolkata";
export const MONDAY = "2026-12-14";
export const SATURDAY = "2026-12-19";

export const settings: DayInput["settings"] = {
  timezone: TIMEZONE,
  transitionMinutes: 10,
  sleep: { window: null, durationMinutes: 480, minimumMinutes: 480 },
  meals: [
    meal("breakfast", "Breakfast", 30, 15),
    meal("lunch", "Lunch", 45, 30),
    meal("dinner", "Dinner", 45, 30),
  ],
};

function meal(
  key: string,
  label: string,
  durationMinutes: number,
  minimumMinutes: number
): Settings["meals"][number] {
  return { key, label, window: null, durationMinutes, minimumMinutes };
}

const ALL_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function template(
  t: Pick<ActivityTemplate, "key" | "label" | "durationMinutes" | "energy"> &
    Partial<ActivityTemplate>
): ActivityTemplate {
  return {
    minimumMinutes: t.durationMinutes,
    splittable: false,
    windows: [],
    location: null,
    prerequisites: [],
    instructions: null,
    ...t,
  };
}

export const templates: ActivityTemplate[] = [
  template({
    key: "brisk-walk",
    label: "Brisk walk",
    durationMinutes: 45,
    minimumMinutes: 30,
    energy: "normal",
    windows: [{ days: [...ALL_DAYS], start: "06:30", end: "19:00" }],
  }),
  template({
    key: "easy-bike",
    label: "Easy bike ride",
    durationMinutes: 45,
    minimumMinutes: 30,
    energy: "normal",
    windows: [{ days: ["sat", "sun"], start: "07:00", end: "17:00" }],
  }),
  template({
    key: "gym-strength",
    label: "Strength session",
    durationMinutes: 60,
    minimumMinutes: 40,
    energy: "high",
    windows: [
      {
        days: ["mon", "tue", "wed", "thu", "fri"],
        start: "11:00",
        end: "19:00",
      },
    ],
  }),
  template({
    key: "home-strength",
    label: "Bodyweight circuit",
    durationMinutes: 30,
    energy: "normal",
  }),
  template({
    key: "reading",
    label: "Reading",
    durationMinutes: 90,
    minimumMinutes: 30,
    splittable: true,
    energy: "low",
  }),
];

export function request(
  r: Pick<ActivityRequest, "goalKey" | "templates" | "minutes"> &
    Partial<ActivityRequest>
): ActivityRequest {
  return {
    id: `${r.goalKey}:1`,
    label: r.goalKey,
    priority: 2,
    preferredTime: "any",
    ...r,
  };
}

export const zoneTwo = request({
  goalKey: "zone-two",
  label: "Zone 2 cardio",
  templates: ["brisk-walk", "easy-bike"],
  minutes: 45,
  preferredTime: "morning",
});

export const strength = request({
  goalKey: "strength",
  label: "Strength training",
  templates: ["gym-strength", "home-strength"],
  minutes: null,
  preferredTime: "afternoon",
});

export function goal(
  g: Pick<Goal, "key" | "label" | "measure" | "target" | "templates"> &
    Partial<Goal>
): Goal {
  return {
    unit: g.measure === "time" ? "minutes" : "sessions",
    period: "week",
    direction: "at_least",
    averagedOver: null,
    priority: 2,
    status: "active",
    spreading: null,
    ...g,
  };
}

/** 150 min a week, "never two days in a row, mornings if possible". */
export const zoneTwoGoal = goal({
  key: "zone-two",
  label: "Zone 2 cardio",
  measure: "time",
  target: 150,
  templates: ["brisk-walk", "easy-bike"],
  spreading: {
    hint: "Never two days in a row, mornings if possible",
    rules: {
      days: [...ALL_DAYS],
      minRestDays: 1,
      maxPerDay: 1,
      preferredTime: "morning",
    },
  },
});

/** Twice a week on weekdays with two days between, afternoons. */
export const strengthGoal = goal({
  key: "strength",
  label: "Strength training",
  measure: "sessions",
  target: 2,
  templates: ["gym-strength", "home-strength"],
  spreading: {
    hint: "Twice a week on weekdays, with at least two days in between",
    rules: {
      days: ["mon", "tue", "wed", "thu", "fri"],
      minRestDays: 2,
      maxPerDay: 1,
      preferredTime: "afternoon",
    },
  },
});

/** Three short sessions a week with no hint: the scheduler spreads them. */
export const mobilityGoal = goal({
  key: "mobility",
  label: "Mobility",
  measure: "sessions",
  target: 3,
  templates: ["home-strength"],
});

/** A local time in India (UTC+5:30, no daylight saving): "2026-12-14 07:15". */
export function ist(local: string): Date {
  return new Date(`${local.replace(" ", "T")}:00+05:30`);
}

/** Last night's Sleep, 23:00 Sunday to 07:00 Monday. */
export const sundayNight: PlanBlock = {
  id: "sleep:2026-12-13",
  kind: "sleep",
  key: "sleep",
  label: "Sleep",
  goalKey: null,
  start: ist("2026-12-13 23:00"),
  end: ist("2026-12-14 07:00"),
};

export function mondayInput(overrides: Partial<DayInput> = {}): DayInput {
  return dayInput(MONDAY, overrides);
}

/** A day starting at 06:00, after a 23:00–07:00 night that runs into it. */
export function dayInput(
  date: string,
  overrides: Partial<DayInput> = {}
): DayInput {
  const eve = new Date(ist(`${date} 00:00`).getTime() - 3600_000);
  return {
    date,
    now: ist(`${date} 06:00`),
    settings,
    templates,
    requests: [],
    carriedIn: {
      ...sundayNight,
      id: `sleep:${eve.toISOString().slice(0, 10)}`,
      start: eve,
      end: ist(`${date} 07:00`),
    },
    ...overrides,
  };
}

/** The plan as he'd read it: "07:15–07:45 Breakfast", in his local time. */
export function view(plan: DayPlan, timeZone = TIMEZONE): string[] {
  return plan.blocks.map(
    (b) => `${clock(b.start, timeZone)}–${clock(b.end, timeZone)} ${b.label}`
  );
}

export function clock(d: Date, timeZone = TIMEZONE): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}
