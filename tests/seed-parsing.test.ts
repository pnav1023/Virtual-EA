import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { parseSeed } from "../src/packages/goals/seed.js";

const exampleSeed = readFileSync(
  new URL("../seed/example.yaml", import.meta.url),
  "utf8"
);

function minimalSeed() {
  return {
    settings: {
      timezone: "America/New_York",
      week_start: "monday",
      review_time: "21:00",
      sleep: {
        window: { start: "23:00", end: "07:00" },
        duration_minutes: 480,
        minimum_minutes: 420,
      },
      meals: [
        {
          key: "lunch",
          label: "Lunch",
          window: { start: "12:00", end: "14:00" },
          duration_minutes: 45,
          minimum_minutes: 30,
        },
      ],
    },
    goals: [
      {
        key: "zone-two",
        label: "Zone 2 cardio",
        measure: "time",
        period: "week",
        target: 150,
        priority: 1,
        templates: ["walk"],
      },
    ],
    templates: [
      {
        key: "walk",
        label: "Walk",
        duration_minutes: 45,
        minimum_minutes: 30,
        energy: "normal",
      },
    ],
  };
}

type Seed = ReturnType<typeof minimalSeed>;

function errorsFor(mutate: (seed: Seed) => void): string[] {
  const seed = minimalSeed();
  mutate(seed);
  const result = parseSeed(stringify(seed));
  if (result.ok) throw new Error("expected the seed to be rejected");
  return result.errors;
}

describe("parsing a seed file", () => {
  it("accepts the example seed", () => {
    const result = parseSeed(exampleSeed);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { settings, goals, templates } = result.config;
    expect(settings).toMatchObject({
      timezone: "America/New_York",
      weekStart: "monday",
      reviewTime: "21:00",
      transitionMinutes: 10,
      sleep: {
        window: { start: "22:30", end: "08:00" },
        durationMinutes: 480,
        minimumMinutes: 420,
      },
    });
    expect(settings.meals.map((m) => m.key)).toEqual([
      "breakfast",
      "lunch",
      "dinner",
    ]);
    expect(goals.map((g) => [g.key, g.status])).toEqual([
      ["sleep", "active"],
      ["zone-two", "active"],
      ["strength", "active"],
      ["steps", "paused"],
    ]);
    expect(goals.find((g) => g.key === "zone-two")?.spreading).toEqual({
      hint: "Never two days in a row, mornings if possible",
      rules: {
        days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
        minRestDays: 1,
        maxPerDay: 1,
        preferredTime: "morning",
      },
    });
    expect(templates.map((t) => t.key)).toEqual([
      "brisk-walk",
      "easy-bike",
      "gym-strength",
    ]);
  });

  it("fills in defaults for optional fields", () => {
    const result = parseSeed(stringify(minimalSeed()));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.settings.transitionMinutes).toBe(10);
    expect(result.config.goals[0]).toMatchObject({
      unit: "minutes",
      status: "active",
      spreading: null,
    });
    expect(result.config.templates[0]).toMatchObject({
      splittable: false,
      windows: [],
      location: null,
      prerequisites: [],
      instructions: null,
    });
  });

  it("fills in spreading rules the hint left out", () => {
    const result = parseSeed(
      stringify({
        ...minimalSeed(),
        goals: [
          {
            ...minimalSeed().goals[0],
            spreading: { hint: "Any time", rules: {} },
          },
        ],
      })
    );

    expect(result.ok && result.config.goals[0]?.spreading?.rules).toEqual({
      days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
      minRestDays: 0,
      maxPerDay: null,
      preferredTime: "any",
    });
  });

  it("accepts limits and weekly-average daily targets, such as nutrition", () => {
    const seed = minimalSeed();
    const result = parseSeed(
      stringify({
        ...seed,
        goals: [
          ...seed.goals,
          {
            key: "protein",
            label: "Protein",
            measure: "quantity",
            unit: "g",
            period: "day",
            averaged_over: "week",
            target: 150,
            priority: 2,
          },
          {
            key: "calories",
            label: "Calories",
            measure: "quantity",
            unit: "kcal",
            period: "day",
            direction: "at_most",
            target: 1750,
            priority: 2,
          },
        ],
      })
    );

    expect(result.ok && result.config.goals.slice(1)).toEqual([
      expect.objectContaining({
        key: "protein",
        direction: "at_least",
        averagedOver: "week",
      }),
      expect.objectContaining({
        key: "calories",
        direction: "at_most",
        averagedOver: null,
      }),
    ]);
  });

  it("lets the planner choose when to sleep when there is no window", () => {
    const seed = minimalSeed();
    const { window: _omit, ...sleep } = seed.settings.sleep;
    const result = parseSeed(
      stringify({ ...seed, settings: { ...seed.settings, sleep } })
    );

    expect(result.ok && result.config.settings.sleep).toEqual({
      window: null,
      durationMinutes: 480,
      minimumMinutes: 420,
    });
  });

  it("lets the planner place meals that have no window", () => {
    const seed = minimalSeed();
    const { window: _omit, ...lunch } = seed.settings.meals[0]!;
    const result = parseSeed(
      stringify({ ...seed, settings: { ...seed.settings, meals: [lunch] } })
    );

    expect(result.ok && result.config.settings.meals[0]?.window).toBeNull();
  });

  it("plans breakfast, lunch and dinner with default minimums when meals are left out", () => {
    const seed = minimalSeed();
    const { meals: _omit, ...settings } = seed.settings;
    const result = parseSeed(stringify({ ...seed, settings }));

    expect(result.ok && result.config.settings.meals).toEqual([
      {
        key: "breakfast",
        label: "Breakfast",
        window: null,
        durationMinutes: 30,
        minimumMinutes: 15,
      },
      {
        key: "lunch",
        label: "Lunch",
        window: null,
        durationMinutes: 45,
        minimumMinutes: 30,
      },
      {
        key: "dinner",
        label: "Dinner",
        window: null,
        durationMinutes: 45,
        minimumMinutes: 30,
      },
    ]);
  });

  it("reports YAML syntax errors with their line", () => {
    const result = parseSeed("settings:\n  timezone: [unclosed\n");

    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.join("\n")).toMatch(/line \d+/);
  });

  it("rejects an empty file", () => {
    const result = parseSeed("");

    expect(result).toEqual({
      ok: false,
      errors: ["The seed file is empty."],
    });
  });

  it.each<[string, (seed: Seed) => void, string]>([
    [
      "a missing section",
      (s) => delete (s as Partial<Seed>).settings,
      "settings: required",
    ],
    [
      "a misspelt field",
      (s) => Object.assign(s.templates[0]!, { minumum_minutes: 30 }),
      'templates.walk: unknown field "minumum_minutes"',
    ],
    [
      "an unknown timezone",
      (s) => (s.settings.timezone = "Mars/Olympus"),
      "settings.timezone: must be an IANA time zone",
    ],
    [
      "a week that doesn't start on Monday",
      (s) => (s.settings.week_start = "sunday"),
      "settings.week_start: only monday is supported",
    ],
    [
      "a time that isn't HH:MM",
      (s) => (s.settings.review_time = "9pm"),
      "settings.review_time: must be a 24-hour time (HH:MM)",
    ],
    [
      "a sleep minimum above its duration",
      (s) => (s.settings.sleep.minimum_minutes = 500),
      "settings.sleep.minimum_minutes: can't be more than duration_minutes (480)",
    ],
    [
      "a sleep window too short for its duration",
      (s) => (s.settings.sleep.window = { start: "01:00", end: "07:00" }),
      "settings.sleep.window: 01:00–07:00 is 360 minutes, shorter than duration_minutes (480)",
    ],
    [
      "a meal window crossing midnight",
      (s) => (s.settings.meals[0]!.window = { start: "23:30", end: "00:30" }),
      "settings.meals.lunch.window: must end after it starts, on the same day",
    ],
    [
      "a duplicate goal key",
      (s) => s.goals.push({ ...s.goals[0]! }),
      'goals.zone-two: key "zone-two" is used twice',
    ],
    [
      "a key that isn't kebab-case",
      (s) => (s.goals[0]!.key = "Zone Two"),
      "goals[0].key: must be lowercase letters, digits and dashes",
    ],
    [
      "a goal naming a template that doesn't exist",
      (s) => (s.goals[0]!.templates = ["walk", "swim"]),
      'goals.zone-two.templates: no template has the key "swim"',
    ],
    [
      "a quantity goal without a unit",
      (s) => (s.goals[0]!.measure = "quantity"),
      "goals.zone-two.unit: required when measure is quantity",
    ],
    [
      "a unit on a time goal",
      (s) => Object.assign(s.goals[0]!, { unit: "hours" }),
      "goals.zone-two.unit: only allowed when measure is quantity",
    ],
    [
      "spreading on a daily goal",
      (s) =>
        Object.assign(s.goals[0]!, {
          period: "day",
          spreading: { hint: "mornings", rules: {} },
        }),
      "goals.zone-two.spreading: only weekly goals can be spread",
    ],
    [
      "a spreading hint without rules",
      (s) => Object.assign(s.goals[0]!, { spreading: { hint: "mornings" } }),
      "goals.zone-two.spreading.rules: required",
    ],
    [
      "more sessions than the rules allow",
      (s) =>
        Object.assign(s.goals[0]!, {
          measure: "sessions",
          target: 4,
          spreading: { rules: { days: ["mon", "wed"], max_per_day: 1 } },
        }),
      "goals.zone-two.target: 4 sessions can't fit on 2 allowed days at 1 a day",
    ],
    [
      "rest days between sessions with several sessions a day",
      (s) =>
        Object.assign(s.goals[0]!, {
          spreading: { rules: { min_rest_days: 1, max_per_day: 2 } },
        }),
      "goals.zone-two.spreading.rules.max_per_day: must be 1 when min_rest_days is set",
    ],
    [
      "a weekly goal averaged over a week",
      (s) => Object.assign(s.goals[0]!, { averaged_over: "week" }),
      "goals.zone-two.averaged_over: only daily goals can be averaged over a week",
    ],
    [
      "spreading on a limit",
      (s) =>
        Object.assign(s.goals[0]!, {
          direction: "at_most",
          spreading: { rules: {} },
        }),
      "goals.zone-two.spreading: only at_least goals can be spread",
    ],
    [
      "a negative target",
      (s) => (s.goals[0]!.target = -5),
      "goals.zone-two.target: must be more than 0",
    ],
    [
      "a template minimum above its duration",
      (s) => (s.templates[0]!.minimum_minutes = 60),
      "templates.walk.minimum_minutes: can't be more than duration_minutes (45)",
    ],
    [
      "a template window shorter than its minimum",
      (s) =>
        Object.assign(s.templates[0]!, {
          windows: [{ start: "12:00", end: "12:15" }],
        }),
      "templates.walk.windows[0]: 12:00–12:15 is 15 minutes, shorter than minimum_minutes (30)",
    ],
    [
      "an unknown energy level",
      (s) => (s.templates[0]!.energy = "extreme"),
      "templates.walk.energy: must be one of low, normal, high",
    ],
  ])("rejects %s with a readable error", (_label, mutate, expected) => {
    expect(errorsFor(mutate)).toContain(expected);
  });

  it("reports every problem at once", () => {
    const errors = errorsFor((s) => {
      s.settings.timezone = "Mars/Olympus";
      s.goals[0]!.target = 0;
    });

    expect(errors).toHaveLength(2);
  });
});
