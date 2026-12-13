import { describe, expect, it } from "vitest";
import type { GoalConfig } from "../src/packages/goals/index.js";
import { applySeed } from "../src/packages/goals/seed.js";
import { runWeeklyPlan } from "../src/packages/jobs/index.js";
import { replanWeek } from "../src/packages/plans/index.js";
import { ensureUser } from "../src/packages/store/index.js";
import { latestPlanRevision } from "../src/packages/store/plans.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import {
  ALLOWED_USER_ID,
  WEBHOOK_SECRET,
  textUpdate,
  useHarness,
} from "./support/harness.js";

const ctx = useHarness();

const meal = (
  key: string,
  label: string,
  duration: number,
  minimum: number
) => ({
  key,
  label,
  window: null,
  durationMinutes: duration,
  minimumMinutes: minimum,
});

// In India, no fixed bedtime, one weekly goal with a spreading hint.
const config: GoalConfig = {
  settings: {
    timezone: "Asia/Kolkata",
    weekStart: "monday",
    reviewTime: "21:00",
    transitionMinutes: 10,
    sleep: { window: null, durationMinutes: 480, minimumMinutes: 480 },
    meals: [
      meal("breakfast", "Breakfast", 30, 15),
      meal("lunch", "Lunch", 45, 30),
      meal("dinner", "Dinner", 45, 30),
    ],
  },
  goals: [
    {
      key: "strength",
      label: "Strength training",
      measure: "sessions",
      unit: "sessions",
      period: "week",
      direction: "at_least",
      averagedOver: null,
      target: 2,
      priority: 2,
      status: "active",
      templates: ["home-strength"],
      spreading: {
        hint: "Weekdays, two days apart, afternoons",
        rules: {
          days: ["mon", "tue", "wed", "thu", "fri"],
          minRestDays: 2,
          maxPerDay: 1,
          preferredTime: "afternoon",
        },
      },
    },
  ],
  templates: [
    {
      key: "home-strength",
      label: "Bodyweight circuit",
      durationMinutes: 30,
      minimumMinutes: 30,
      splittable: false,
      energy: "normal",
      windows: [],
      location: null,
      prerequisites: [],
      instructions: null,
    },
  ],
};

let nextUpdateId = 900;
async function send(text: string, nowIso: string): Promise<string> {
  ctx.now = new Date(nowIso);
  const res = await ctx.app.inject({
    method: "POST",
    url: "/telegram/webhook",
    headers: { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
    payload: textUpdate({ updateId: nextUpdateId++, text }),
  });
  expect(res.statusCode).toBe(200);
  return ctx.telegram.sent.at(-1)!.text;
}

function runJob(nowIso: string) {
  return runWeeklyPlan(
    { db: ctx.db, telegram: ctx.telegram, telegramUserId: ALLOWED_USER_ID },
    new Date(nowIso)
  );
}

async function planEvents() {
  return (await listAuditEvents(ctx.db, ALLOWED_USER_ID)).filter(
    (e) => e.action === "plan_revised"
  );
}

describe("the Sunday-night weekly plan", () => {
  it("waits for the review time on Sunday", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);

    // 20:55 in India on Sunday Dec 13.
    expect(await runJob("2026-12-13T15:25:00Z")).toBe("not_due");
    // 21:05 on Saturday.
    expect(await runJob("2026-12-12T15:35:00Z")).toBe("not_due");
    expect(ctx.telegram.sent).toEqual([]);
  });

  it("plans next Monday to Sunday once, and sends it", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);

    // 21:05 in India on Sunday Dec 13.
    expect(await runJob("2026-12-13T15:35:00Z")).toBe("sent");
    expect(await runJob("2026-12-13T15:50:00Z")).toBe("already_planned");

    expect(ctx.telegram.sent).toHaveLength(1);
    const text = ctx.telegram.sent[0]!.text;
    expect(text.split("\n").slice(0, 9)).toEqual([
      "Your week, 14–20 December",
      "",
      "Monday 14",
      "07:15–07:45 Breakfast",
      "12:00–12:30 Bodyweight circuit",
      "13:30–14:15 Lunch",
      "20:00–20:45 Dinner",
      "23:00–07:00 Sleep",
      "",
    ]);
    expect(text).toContain(
      "Friday 18\n07:15–07:45 Breakfast\n12:00–12:30 Bodyweight circuit"
    );
    expect(text.split("\n").at(-1)).toBe("Next: Breakfast at 07:15 on Monday.");
    expect(await planEvents()).toEqual([
      {
        actor: "assistant",
        action: "plan_revised",
        details: {
          week: "2026-12-14",
          revision: 1,
          trigger: "weekly_job",
          blocks: 30,
          shortfalls: 0,
        },
      },
    ]);
  });

  it("does nothing before a seed is applied", async () => {
    expect(await runJob("2026-12-13T15:35:00Z")).toBe("no_settings");
  });
});

describe("/week and /today", () => {
  it("/week shows the planned week, and /today shows the same day from it", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);
    await runJob("2026-12-13T15:35:00Z");

    // Monday 10:00.
    const week = await send("/week", "2026-12-14T04:30:00Z");
    expect(week).toBe(
      ctx.telegram.sent[0]!.text.replace(
        /Next: .*$/,
        "Next: Bodyweight circuit at 12:00."
      )
    );

    expect(await send("/today", "2026-12-14T04:30:00Z")).toBe(
      [
        "Today, Monday 14 December",
        "",
        "07:15–07:45 Breakfast",
        "12:00–12:30 Bodyweight circuit",
        "13:30–14:15 Lunch",
        "20:00–20:45 Dinner",
        "23:00–07:00 Sleep (into tomorrow)",
        "",
        "Next: Bodyweight circuit at 12:00.",
      ].join("\n")
    );
    expect(await planEvents()).toHaveLength(1);
  });

  it("/week plans the rest of the current week when there is no plan yet", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);

    // Wednesday 10:00: one session fits today, and no weekday is left two
    // rest days after it, so the other is a shortfall.
    const week = await send("/week", "2026-12-16T04:30:00Z");

    expect(week.split("\n").slice(0, 2)).toEqual([
      "Your week, 14–20 December",
      "",
    ]);
    expect(week).not.toContain("Monday 14");
    expect(week).toContain(
      "Wednesday 16\n10:00–10:30 Breakfast\n12:00–12:30 Bodyweight circuit"
    );
    expect(week).toContain(
      "Not planned: Strength training, 1 session (no allowed day left this week)"
    );
    expect(await planEvents()).toMatchObject([
      { details: { week: "2026-12-14", revision: 1, trigger: "week_command" } },
    ]);
  });

  it("keeps today's existing plan when the week is planned later the same day", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, config);
    const today = await send("/today", "2026-12-16T04:30:00Z");

    await send("/week", "2026-12-16T05:30:00Z");

    const after = await send("/today", "2026-12-16T05:30:00Z");
    expect(today).toContain("10:00–10:30 Breakfast\n13:30–14:15 Lunch");
    expect(after).toContain(
      "10:00–10:30 Breakfast\n12:00–12:30 Bodyweight circuit\n13:30–14:15 Lunch"
    );
  });
});

it("a replan adds a revision whose parent is the one it replaces, and respreads a miss", async () => {
  await applySeed(ctx.db, ALLOWED_USER_ID, config);
  await runJob("2026-12-13T15:35:00Z");
  const userId = await ensureUser(ctx.db, ALLOWED_USER_ID);
  const first = await latestPlanRevision(ctx.db, userId, "week", "2026-12-14");

  // Monday 18:00: the 12:00 session didn't happen.
  await replanWeek(ctx.db, {
    userId,
    now: new Date("2026-12-14T12:30:00Z"),
    trigger: "missed_report",
    actor: "user_via_telegram",
    missed: ["strength:1@2026-12-14"],
  });

  const second = await latestPlanRevision(ctx.db, userId, "week", "2026-12-14");
  expect(second).toMatchObject({
    number: 2,
    parentId: first!.id,
    trigger: "missed_report",
    actor: "user_via_telegram",
  });
  // Friday keeps its session and the missed one moves to Tuesday, two rest
  // days before Friday.
  const sessions = (second!.blocks as { goalKey: string; id: string }[])
    .filter((b) => b.goalKey === "strength")
    .map((b) => b.id);
  expect(sessions).toEqual([
    "strength:1@2026-12-14",
    "strength:1@2026-12-15",
    "strength:1@2026-12-18",
  ]);
  expect(second!.shortfalls).toEqual([]);
});
