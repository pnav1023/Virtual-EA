import { describe, expect, it } from "vitest";
import { planWeek, type WeekInput, type WeekPlan } from "../index.js";
import {
  MONDAY,
  TIMEZONE,
  clock,
  ist,
  mobilityGoal,
  settings,
  strengthGoal,
  templates,
  zoneTwoGoal,
} from "./fixtures.js";

function weekInput(overrides: Partial<WeekInput> = {}): WeekInput {
  return {
    weekStart: MONDAY,
    // Sunday 21:00, when the weekly plan is made.
    now: ist("2026-12-13 21:00"),
    settings,
    templates,
    goals: [zoneTwoGoal, strengthGoal],
    ...overrides,
  };
}

/** Activity blocks as he'd read them: "Mon 08:00–08:40 Brisk walk". */
function activities(plan: WeekPlan): string[] {
  return plan.blocks
    .filter((b) => b.kind === "activity")
    .map(
      (b) => `${weekday(b.start)} ${clock(b.start)}–${clock(b.end)} ${b.label}`
    );
}

function weekday(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TIMEZONE,
    weekday: "short",
  }).format(d);
}

describe("a fresh week", () => {
  it("spreads each weekly goal by its rules: allowed days, rest days, one a day, preferred time", () => {
    const plan = planWeek(weekInput());

    // Zone 2: 150 min as four 40-min walks, never two days in a row.
    // Strength: two weekday sessions with two days between, afternoons.
    expect(activities(plan)).toEqual([
      "Mon 08:00–08:40 Brisk walk",
      "Mon 12:00–13:00 Strength session",
      "Wed 08:00–08:40 Brisk walk",
      "Fri 08:00–08:40 Brisk walk",
      "Fri 12:00–13:00 Strength session",
      "Sun 08:00–08:40 Brisk walk",
    ]);
    expect(plan.shortfalls).toEqual([]);
  });

  it("without a hint, spreads sessions evenly over the week, one a day", () => {
    const plan = planWeek(weekInput({ goals: [mobilityGoal] }));

    expect(activities(plan)).toEqual([
      "Tue 08:00–08:30 Bodyweight circuit",
      "Thu 08:00–08:30 Bodyweight circuit",
      "Sat 08:00–08:30 Bodyweight circuit",
    ]);
  });

  it("plans every day across 24 hours, each night's Sleep carried into the next day", () => {
    const plan = planWeek(weekInput({ goals: [] }));
    const nights = plan.blocks.filter((b) => b.kind === "sleep");

    expect(
      nights.map((b) => `${weekday(b.start)} ${clock(b.start)}–${clock(b.end)}`)
    ).toEqual([
      "Mon 23:00–07:00",
      "Tue 23:00–07:00",
      "Wed 23:00–07:00",
      "Thu 23:00–07:00",
      "Fri 23:00–07:00",
      "Sat 23:00–07:00",
      "Sun 23:00–07:00",
    ]);
    expect(plan.blocks.filter((b) => b.kind === "meal")).toHaveLength(21);
  });
});

describe("a mid-week miss", () => {
  const original = planWeek(
    weekInput({ goals: [zoneTwoGoal, strengthGoal, mobilityGoal] })
  );

  it("is never doubled up: what no allowed day can take is a shortfall", () => {
    // Monday's walk didn't happen. Walks need a rest day between them, and
    // Wednesday, Friday and Sunday already have one.
    const plan = planWeek(
      weekInput({
        goals: [zoneTwoGoal, strengthGoal, mobilityGoal],
        now: ist("2026-12-15 10:00"),
        previous: original.blocks,
        missed: ["zone-two:1@2026-12-14"],
      })
    );

    expect(activities(plan).filter((a) => a.endsWith("Brisk walk"))).toEqual([
      "Mon 08:00–08:40 Brisk walk",
      "Wed 08:00–08:40 Brisk walk",
      "Fri 08:00–08:40 Brisk walk",
      "Sun 08:00–08:40 Brisk walk",
    ]);
    expect(plan.shortfalls).toEqual([
      {
        kind: "activity",
        key: "brisk-walk",
        goalKey: "zone-two",
        label: "Zone 2 cardio",
        wantedMinutes: 40,
        plannedMinutes: 0,
        reason: "no_day",
        date: null,
        sessions: null,
      },
    ]);
  });

  it("is spread over the remaining days within the cap when the rules allow", () => {
    // Tuesday's mobility session didn't happen; Thursday and Saturday keep
    // theirs and one more day takes the third, never two on one day.
    const plan = planWeek(
      weekInput({
        goals: [zoneTwoGoal, strengthGoal, mobilityGoal],
        now: ist("2026-12-16 10:00"),
        previous: original.blocks,
        missed: ["mobility:1@2026-12-15"],
      })
    );

    const mobility = plan.blocks.filter(
      (b) => b.goalKey === "mobility" && b.start >= ist("2026-12-16 10:00")
    );
    expect(mobility.map((b) => weekday(b.start))).toEqual([
      "Thu",
      "Fri",
      "Sat",
    ]);
    expect(plan.shortfalls).toEqual([]);
  });

  it("keeps everything that has started exactly as it was", () => {
    const now = ist("2026-12-16 10:00");
    const plan = planWeek(
      weekInput({
        goals: [zoneTwoGoal, strengthGoal, mobilityGoal],
        now,
        previous: original.blocks,
        missed: ["mobility:1@2026-12-15"],
      })
    );

    const started = original.blocks.filter((b) => b.start < now);
    expect(plan.blocks.filter((b) => b.start < now)).toEqual(started);
  });
});

it("moves a session to a later allowed day when its own day has no room", () => {
  const gymTwiceAWeek = {
    ...strengthGoal,
    templates: ["gym-strength"],
    spreading: {
      hint: null,
      rules: { ...strengthGoal.spreading!.rules, minRestDays: 0 },
    },
  };
  const plan = planWeek(
    weekInput({
      goals: [gymTwiceAWeek],
      // Tuesday's gym hours are taken.
      busy: [{ start: ist("2026-12-15 11:00"), end: ist("2026-12-15 19:00") }],
    })
  );

  expect(activities(plan)).toEqual([
    "Wed 12:00–13:00 Strength session",
    "Thu 12:00–13:00 Strength session",
  ]);
  expect(plan.shortfalls).toEqual([]);
});
