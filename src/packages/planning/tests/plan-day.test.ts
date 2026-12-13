import { describe, expect, it } from "vitest";
import { planDay } from "../index.js";
import {
  SATURDAY,
  dayInput,
  ist,
  mondayInput,
  request,
  settings,
  strength,
  sundayNight,
  templates,
  view,
  zoneTwo,
} from "./fixtures.js";

describe("a day with only Sleep and meals", () => {
  it("keeps last night's Sleep, spreads the meals over the waking day and plans tonight's Sleep", () => {
    const plan = planDay(mondayInput());

    expect(view(plan)).toEqual([
      "23:00–07:00 Sleep",
      "07:15–07:45 Breakfast",
      "13:30–14:15 Lunch",
      "20:00–20:45 Dinner",
      "23:00–07:00 Sleep",
    ]);
    expect(plan.shortfalls).toEqual([]);
  });
});

describe("activities", () => {
  it("places each request at its preferred time of day, by priority, around the meals", () => {
    const plan = planDay(mondayInput({ requests: [strength, zoneTwo] }));

    expect(view(plan)).toEqual([
      "23:00–07:00 Sleep",
      "07:15–07:45 Breakfast",
      "08:00–08:45 Brisk walk",
      "12:00–13:00 Strength session",
      "13:30–14:15 Lunch",
      "20:00–20:45 Dinner",
      "23:00–07:00 Sleep",
    ]);
    expect(plan.blocks.find((b) => b.key === "gym-strength")).toMatchObject({
      kind: "activity",
      goalKey: "strength",
    });
  });

  it.each([
    {
      when: "his energy is low and every alternative needs more",
      input: mondayInput({ requests: [strength], energy: "low" }),
      expected: { shortfall: "energy" },
    },
    {
      when: "his energy is normal: the lower-demand approved alternative",
      input: mondayInput({ requests: [strength], energy: "normal" }),
      expected: { block: "12:00–12:30 Bodyweight circuit" },
    },
    {
      when: "he avoids the walk on a Saturday: the approved bike ride instead",
      input: dayInput(SATURDAY, { requests: [zoneTwo], avoid: ["brisk-walk"] }),
      expected: { block: "08:00–08:45 Easy bike ride" },
    },
    {
      when: "he avoids the walk on a Monday, when the bike ride has no window",
      input: mondayInput({ requests: [zoneTwo], avoid: ["brisk-walk"] }),
      expected: { shortfall: "avoided" },
    },
    {
      when: "no alternative has a window on this day",
      input: mondayInput({
        requests: [
          request({
            goalKey: "outdoors",
            templates: ["easy-bike"],
            minutes: 45,
          }),
        ],
      }),
      expected: { shortfall: "no_window" },
    },
    {
      when: "an allowed alternative has no free time left in its window",
      input: mondayInput({
        requests: [{ ...strength, templates: ["gym-strength"] }],
        busy: [
          { start: ist("2026-12-14 10:00"), end: ist("2026-12-14 21:00") },
        ],
      }),
      expected: { shortfall: "no_time" },
    },
  ])("$when", ({ input, expected }) => {
    const plan = planDay(input);
    const activities = plan.blocks.filter((b) => b.kind === "activity");

    if ("block" in expected) {
      expect(view({ blocks: activities, shortfalls: [] })).toEqual([
        expected.block,
      ]);
      expect(plan.shortfalls).toEqual([]);
    } else {
      expect(activities).toEqual([]);
      expect(plan.shortfalls).toEqual([
        expect.objectContaining({
          kind: "activity",
          goalKey: input.requests[0]!.goalKey,
          plannedMinutes: 0,
          reason: expected.shortfall,
        }),
      ]);
    }
  });

  it("splits a splittable activity into two pieces when it doesn't fit whole", () => {
    const plan = planDay(
      mondayInput({
        settings: { ...settings, meals: [] },
        requests: [
          request({ goalKey: "reading", templates: ["reading"], minutes: 90 }),
        ],
        busy: [
          { start: ist("2026-12-14 08:25"), end: ist("2026-12-14 19:00") },
          { start: ist("2026-12-14 20:25"), end: ist("2026-12-14 22:50") },
        ],
      })
    );

    expect(view(plan)).toEqual([
      "23:00–07:00 Sleep",
      "07:15–08:15 Reading",
      "19:15–19:45 Reading",
      "23:00–07:00 Sleep",
    ]);
  });

  it("never splits an activity that isn't splittable", () => {
    const plan = planDay(
      mondayInput({
        settings: { ...settings, meals: [] },
        requests: [
          request({
            goalKey: "zone-two",
            templates: ["brisk-walk"],
            minutes: 90,
          }),
        ],
        busy: [
          { start: ist("2026-12-14 08:25"), end: ist("2026-12-14 19:00") },
        ],
      })
    );

    expect(plan.blocks.filter((b) => b.kind === "activity")).toEqual([]);
    expect(plan.shortfalls).toMatchObject([
      { goalKey: "zone-two", wantedMinutes: 90, reason: "no_time" },
    ]);
  });
});

describe("replanning", () => {
  const morning = mondayInput({ requests: [strength, zoneTwo] });
  const original = planDay(morning);
  // 23:00 Sleep, 07:15 Breakfast, 08:00 Brisk walk, 12:00 Strength session,
  // 13:30 Lunch, 20:00 Dinner, 23:00 Sleep.

  it("moves only the blocks a new commitment displaces, keeping their ids", () => {
    const plan = planDay({
      ...morning,
      now: ist("2026-12-14 10:00"),
      previous: original.blocks,
      busy: [{ start: ist("2026-12-14 12:00"), end: ist("2026-12-14 13:00") }],
    });

    expect(view(plan)).toEqual([
      "23:00–07:00 Sleep",
      "07:15–07:45 Breakfast",
      "08:00–08:45 Brisk walk",
      "13:30–14:15 Lunch",
      "14:30–15:30 Strength session",
      "20:00–20:45 Dinner",
      "23:00–07:00 Sleep",
    ]);
    expect(plan.blocks.map((b) => b.id).sort()).toEqual(
      original.blocks.map((b) => b.id).sort()
    );
  });

  it("never changes elapsed time, even when a commitment now covers it", () => {
    const now = ist("2026-12-14 10:00");
    const plan = planDay({
      ...morning,
      now,
      previous: original.blocks,
      busy: [{ start: ist("2026-12-14 07:00"), end: ist("2026-12-14 09:30") }],
    });

    const elapsed = original.blocks.filter((b) => b.start < now);
    expect(plan.blocks.filter((b) => b.start < now)).toEqual(elapsed);
  });

  it("after a late wake-up, re-places missed blocks once in free time and leaves the rest of the day alone", () => {
    const plan = planDay({
      ...morning,
      now: ist("2026-12-14 10:00"),
      previous: original.blocks,
      missed: ["meal:breakfast:2026-12-14", "zone-two:1@2026-12-14"],
    });

    expect(view(plan)).toEqual([
      "23:00–07:00 Sleep",
      "07:15–07:45 Breakfast",
      "08:00–08:45 Brisk walk",
      "10:00–10:30 Breakfast",
      "10:45–11:30 Brisk walk",
      "12:00–13:00 Strength session",
      "13:30–14:15 Lunch",
      "20:00–20:45 Dinner",
      "23:00–07:00 Sleep",
    ]);
    // The missed blocks stay in the record as they were planned.
    expect(plan.blocks).toEqual(expect.arrayContaining(original.blocks));
    expect(plan.shortfalls).toEqual([]);
  });

  it("after a late wake-up with no room left, reports the missed activity instead of squeezing the day", () => {
    const plan = planDay({
      ...morning,
      now: ist("2026-12-14 10:00"),
      previous: original.blocks,
      missed: ["zone-two:1@2026-12-14"],
      busy: [
        { start: ist("2026-12-14 10:00"), end: ist("2026-12-14 11:50") },
        { start: ist("2026-12-14 14:25"), end: ist("2026-12-14 19:30") },
      ],
    });

    expect(plan.blocks).toEqual(original.blocks);
    expect(plan.shortfalls).toEqual([
      {
        kind: "activity",
        key: "brisk-walk",
        goalKey: "zone-two",
        label: "Zone 2 cardio",
        wantedMinutes: 45,
        plannedMinutes: 0,
        reason: "no_time",
      },
    ]);
  });

  it("a first plan made mid-day starts now and leaves out meals whose time has passed", () => {
    const plan = planDay(
      mondayInput({ now: ist("2026-12-14 15:00"), carriedIn: null })
    );

    expect(view(plan)).toEqual([
      "15:00–15:45 Lunch",
      "20:00–20:45 Dinner",
      "23:00–07:00 Sleep",
    ]);
  });

  it("gives up an activity's time rather than leave Sleep short before an early flight", () => {
    const evening = mondayInput({
      requests: [
        request({
          goalKey: "reading",
          label: "Reading",
          templates: ["reading"],
          minutes: 60,
          preferredTime: "evening",
        }),
      ],
      busy: [{ start: ist("2026-12-14 17:00"), end: ist("2026-12-14 19:50") }],
    });
    const before = planDay(evening);
    expect(view(before).slice(-3)).toEqual([
      "20:00–20:45 Dinner",
      "21:00–22:00 Reading",
      "23:00–07:00 Sleep",
    ]);

    const after = planDay({
      ...evening,
      now: ist("2026-12-14 20:30"),
      previous: before.blocks,
      busy: [
        ...evening.busy!,
        { start: ist("2026-12-15 06:10"), end: ist("2026-12-15 12:00") },
      ],
    });

    expect(view(after).slice(-2)).toEqual([
      "20:00–20:45 Dinner",
      "22:00–06:00 Sleep",
    ]);
    expect(after.shortfalls).toMatchObject([
      { goalKey: "reading", wantedMinutes: 60, reason: "no_time" },
    ]);
  });
});

it("keeps every rule through a day replanned each hour as meetings keep appearing", () => {
  let input = mondayInput({ requests: [strength, zoneTwo] });
  let plan = planDay(input);
  const busy: { start: Date; end: Date }[] = [];

  for (let hour = 7; hour <= 22; hour++) {
    const now = ist(`2026-12-14 ${String(hour).padStart(2, "0")}:05`);
    // A 50-minute meeting appears two hours ahead.
    busy.push({
      start: new Date(now.getTime() + 2 * 3600_000),
      end: new Date(now.getTime() + 2 * 3600_000 + 50 * 60_000),
    });
    const before = plan;
    input = { ...input, now, previous: before.blocks, busy: [...busy] };
    plan = planDay(input);

    const started = before.blocks.filter((b) => b.start < now);
    expect(plan.blocks).toEqual(expect.arrayContaining(started));
    for (const b of plan.blocks) {
      if (!started.includes(b)) expect(b.start >= now).toBe(true);
    }
    const sorted = [...plan.blocks, ...busy].sort(
      (a, b) => a.start.getTime() - b.start.getTime()
    );
    sorted.slice(1).forEach((b, i) => {
      if (b.start < now) return;
      const gap = b.start.getTime() - sorted[i]!.end.getTime();
      expect(gap).toBeGreaterThanOrEqual(10 * 60_000);
    });
    for (const b of plan.blocks.filter((b) => b.kind === "sleep")) {
      expect(b.end.getTime() - b.start.getTime()).toBeGreaterThanOrEqual(
        480 * 60_000
      );
    }
  }
});

describe("Sleep", () => {
  it("moves later around a late-night meeting instead of getting shorter, and dinner follows it", () => {
    const plan = planDay(
      mondayInput({
        busy: [
          { start: ist("2026-12-14 23:30"), end: ist("2026-12-15 00:30") },
        ],
      })
    );

    expect(view(plan)).toEqual([
      "23:00–07:00 Sleep",
      "07:15–07:45 Breakfast",
      "14:30–15:15 Lunch",
      "21:45–22:30 Dinner",
      "00:45–08:45 Sleep",
    ]);
  });

  it("is reported as a shortfall, not shortened below its minimum, when the night is taken", () => {
    const plan = planDay(
      mondayInput({
        // A long-haul flight from mid-afternoon to the next afternoon.
        busy: [
          { start: ist("2026-12-14 15:00"), end: ist("2026-12-15 15:00") },
        ],
      })
    );

    expect(plan.blocks.filter((b) => b.kind === "sleep")).toEqual([
      sundayNight,
    ]);
    expect(plan.shortfalls).toContainEqual({
      kind: "sleep",
      key: "sleep",
      goalKey: null,
      label: "Sleep",
      wantedMinutes: 480,
      plannedMinutes: 0,
      reason: "no_time",
    });
  });

  it("is shortened toward its minimum, never under it, when the full length doesn't fit", () => {
    const plan = planDay(
      mondayInput({
        settings: {
          ...settings,
          sleep: { window: null, durationMinutes: 540, minimumMinutes: 450 },
        },
        busy: [
          { start: ist("2026-12-14 21:00"), end: ist("2026-12-14 22:50") },
          { start: ist("2026-12-15 07:10"), end: ist("2026-12-15 09:00") },
        ],
      })
    );

    // 9 h planned, 7 h 30 min minimum, and 8 h between the two commitments.
    expect(view(plan).at(-1)).toBe("23:00–07:00 Sleep");
  });

  it("stays inside the sleep window when one is set", () => {
    const plan = planDay(
      mondayInput({
        settings: {
          ...settings,
          sleep: {
            window: { start: "22:00", end: "07:00" },
            durationMinutes: 480,
            minimumMinutes: 420,
          },
        },
        busy: [
          { start: ist("2026-12-14 21:30"), end: ist("2026-12-14 23:30") },
        ],
      })
    );

    // The longest that fits between the meeting and the window's end.
    expect(view(plan).at(-1)).toBe("23:45–07:00 Sleep");
  });

  it("is 8 real hours on the night clocks go back", () => {
    // New York leaves daylight saving at 02:00 on Sunday Nov 7, 2027.
    const plan = planDay({
      date: "2027-11-06",
      now: new Date("2027-11-06T12:00:00Z"),
      settings: { ...settings, timezone: "America/New_York" },
      templates,
      requests: [],
    });

    const tonight = plan.blocks.at(-1)!;
    expect(tonight.kind).toBe("sleep");
    expect(tonight.end.getTime() - tonight.start.getTime()).toBe(8 * 3600_000);
    expect(view(plan, "America/New_York").at(-1)).toBe("00:00–07:00 Sleep");
  });
});
