import { describe, expect, it } from "vitest";
import type { GoalConfig } from "../src/packages/goals/index.js";
import { applySeed } from "../src/packages/goals/seed.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import {
  ALLOWED_USER_ID,
  WEBHOOK_SECRET,
  textUpdate,
  useHarness,
} from "./support/harness.js";

const ctx = useHarness();

// Shaped like his own setup: in India, no fixed bedtime, at least 8 h of
// sleep, the default meals, and tracked goals that aren't scheduled.
const config: GoalConfig = {
  settings: {
    timezone: "Asia/Kolkata",
    weekStart: "monday",
    reviewTime: "21:00",
    transitionMinutes: 10,
    sleep: { window: null, durationMinutes: 480, minimumMinutes: 480 },
    meals: [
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
    ],
  },
  goals: [
    {
      key: "steps",
      label: "Steps",
      measure: "quantity",
      unit: "steps",
      period: "day",
      direction: "at_least",
      averagedOver: null,
      target: 10000,
      priority: 2,
      status: "active",
      templates: [],
      spreading: null,
    },
  ],
  templates: [],
};

const readingGoal: GoalConfig["goals"][number] = {
  key: "reading",
  label: "Reading",
  measure: "time",
  unit: "minutes",
  period: "day",
  direction: "at_least",
  averagedOver: null,
  target: 45,
  priority: 3,
  status: "active",
  templates: ["reading"],
  spreading: null,
};

const readingTemplate: GoalConfig["templates"][number] = {
  key: "reading",
  label: "Reading",
  durationMinutes: 45,
  minimumMinutes: 30,
  splittable: false,
  energy: "low",
  windows: [
    {
      days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
      start: "17:00",
      end: "22:00",
    },
  ],
  location: null,
  prerequisites: [],
  instructions: null,
};

let nextUpdateId = 500;
async function send(text: string, nowIso: string): Promise<string> {
  ctx.now = new Date(nowIso);
  const res = await ctx.app.inject({
    method: "POST",
    url: "/telegram/webhook",
    headers: { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
    payload: textUpdate({ updateId: nextUpdateId++, text }),
  });
  expect(res.statusCode).toBe(200);
  const last = ctx.telegram.sent.at(-1);
  if (!last) throw new Error("the bot sent nothing");
  return last.text;
}

async function planRevisions() {
  return (await listAuditEvents(ctx.db, ALLOWED_USER_ID)).filter(
    (e) => e.action === "plan_revised"
  );
}

describe("/today", () => {
  it("plans the rest of the day across all 24 hours and ends with the next action", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);

    // 10:00 in India on Monday Dec 14.
    expect(await send("/today", "2026-12-14T04:30:00Z")).toBe(
      [
        "Today, Monday 14 December",
        "",
        "10:00–10:30 Breakfast",
        "13:30–14:15 Lunch",
        "20:00–20:45 Dinner",
        "23:00–07:00 Sleep (into tomorrow)",
        "",
        "Now: Breakfast until 10:30.",
      ].join("\n")
    );
  });

  it("stores the plan once as a revision by the assistant and shows the same plan again", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);

    const first = await send("/today", "2026-12-14T04:30:00Z");
    // 13:40, during lunch.
    const second = await send("/today", "2026-12-14T08:10:00Z");

    expect(second.split("\n").slice(0, -1)).toEqual(
      first.split("\n").slice(0, -1)
    );
    expect(second.split("\n").at(-1)).toBe("Now: Lunch until 14:15.");
    expect(await planRevisions()).toEqual([
      {
        actor: "assistant",
        action: "plan_revised",
        details: {
          date: "2026-12-14",
          revision: 1,
          trigger: "today_command",
          blocks: 4,
          shortfalls: 0,
        },
      },
    ]);
  });

  it("starts the next day from last night's Sleep", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);
    await send("/today", "2026-12-14T04:30:00Z");

    // 06:30 in India on Tuesday, still asleep.
    expect(await send("/today", "2026-12-15T01:00:00Z")).toBe(
      [
        "Today, Tuesday 15 December",
        "",
        "23:00–07:00 Sleep (from last night)",
        "07:15–07:45 Breakfast",
        "13:30–14:15 Lunch",
        "20:00–20:45 Dinner",
        "23:00–07:00 Sleep (into tomorrow)",
        "",
        "Now: Sleep until 07:00.",
      ].join("\n")
    );
  });

  it("schedules daily time goals that have activities and lists what doesn't fit", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, {
      ...config,
      goals: [...config.goals, readingGoal],
      templates: [readingTemplate],
    });

    // 21:25, with dinner still to come; Reading's window closes at 22:00.
    const reply = await send("/today", "2026-12-14T15:55:00Z");

    expect(reply).toBe(
      [
        "Today, Monday 14 December",
        "",
        "21:30–22:15 Dinner",
        "23:00–07:00 Sleep (into tomorrow)",
        "",
        "Not planned: Reading, 45 min (no time left)",
        "",
        "Next: Dinner at 21:30.",
      ].join("\n")
    );
  });

  it("includes the activity when there is time for it", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, {
      ...config,
      goals: [...config.goals, readingGoal],
      templates: [readingTemplate],
    });

    expect(await send("/today", "2026-12-14T04:30:00Z")).toContain(
      "17:00–17:45 Reading"
    );
  });

  it("says how to add settings before a seed is applied", async () => {
    expect(await send("/today", "2026-12-14T04:30:00Z")).toBe(
      "No settings yet. Apply a seed file to add them (see the README)."
    );
    expect(await planRevisions()).toEqual([]);
  });
});
