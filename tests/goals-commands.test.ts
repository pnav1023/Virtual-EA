import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applySeed, parseSeed } from "../src/packages/goals/seed.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import {
  ALLOWED_USER_ID,
  WEBHOOK_SECRET,
  textUpdate,
  useHarness,
} from "./support/harness.js";

const ctx = useHarness();

async function applyExampleSeed() {
  const result = parseSeed(
    readFileSync(new URL("../seed/example.yaml", import.meta.url), "utf8")
  );
  if (!result.ok) throw new Error(result.errors.join("\n"));
  await applySeed(ctx.db, ALLOWED_USER_ID, result.config);
}

let nextUpdateId = 100;
async function send(text: string): Promise<string> {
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

describe("/goals", () => {
  it("lists active goals by priority, with the spreading rules it understood", async () => {
    await applyExampleSeed();

    expect(await send("/goals")).toBe(
      [
        "Your goals",
        "",
        "1. Sleep: 450 min a day (priority 1)",
        "",
        "2. Zone 2 cardio: 150 min a week (priority 2)",
        "   Activities: Brisk walk, Easy bike ride",
        '   Your hint: "Never two days in a row, mornings if possible"',
        "   Rules: any day; at least 1 rest day between sessions; at most 1 a day; mornings",
        "",
        "3. Strength training: 2 sessions a week (priority 2)",
        "   Activities: Strength session",
        '   Your hint: "Twice a week on weekdays, with at least two days in between"',
        "   Rules: Mon, Tue, Wed, Thu, Fri; at least 2 rest days between sessions; at most 1 a day; afternoons",
        "",
        "Paused: Steps (8,000 steps a day)",
      ].join("\n")
    );
  });

  it("says how to add goals before a seed is applied", async () => {
    expect(await send("/goals")).toBe(
      "No goals yet. Apply a seed file to add them (see the README)."
    );
  });

  it("works with the bot's username appended, as in group-style menus", async () => {
    await applyExampleSeed();

    expect(await send("/goals@virtual_ea_bot")).toMatch(/^Your goals/);
  });

  it("records the reply in the audit trail", async () => {
    await send("/goals");

    const events = await listAuditEvents(ctx.db, ALLOWED_USER_ID);
    expect(events.at(-1)).toMatchObject({
      action: "message_sent",
      details: { kind: "goals" },
    });
  });
});

it("describes limits, weekly averages and meals without windows", async () => {
  const seed = parseSeed(
    readFileSync(new URL("../seed/example.yaml", import.meta.url), "utf8")
  );
  if (!seed.ok) throw new Error(seed.errors.join("\n"));
  const { settings } = seed.config;
  await applySeed(ctx.db, ALLOWED_USER_ID, {
    settings: {
      ...settings,
      sleep: { ...settings.sleep, window: null },
      meals: [{ ...settings.meals[0]!, window: null }],
    },
    templates: [],
    goals: [
      {
        key: "protein",
        label: "Protein",
        measure: "quantity",
        unit: "g",
        period: "day",
        direction: "at_least",
        averagedOver: "week",
        target: 150,
        priority: 1,
        status: "active",
        templates: [],
        spreading: null,
      },
      {
        key: "calories",
        label: "Calories",
        measure: "quantity",
        unit: "kcal",
        period: "day",
        direction: "at_most",
        averagedOver: null,
        target: 1750,
        priority: 1,
        status: "active",
        templates: [],
        spreading: null,
      },
    ],
  });

  expect(await send("/goals")).toBe(
    [
      "Your goals",
      "",
      "1. Protein: 150 g a day, averaged over the week (priority 1)",
      "",
      "2. Calories: at most 1,750 kcal a day (priority 1)",
    ].join("\n")
  );
  const settingsReply = await send("/settings");
  expect(settingsReply).toContain(
    "Sleep: placed by the planner, 8 h planned, never under 7 h"
  );
  expect(settingsReply).toContain(
    "Breakfast: placed by the planner, 30 min planned, never under 15 min"
  );
});

describe("/settings", () => {
  it("shows the timezone, week, review time and protected minimums", async () => {
    await applyExampleSeed();

    expect(await send("/settings")).toBe(
      [
        "Your settings",
        "",
        "Timezone: America/New_York",
        "Week: Monday to Sunday",
        "Review time: 21:00",
        "Gap between blocks: 10 min",
        "",
        "Sleep: between 22:30 and 08:00, 8 h planned, never under 7 h",
        "Breakfast: between 07:00 and 10:00, 30 min planned, never under 15 min",
        "Lunch: between 12:00 and 14:30, 45 min planned, never under 30 min",
        "Dinner: between 18:00 and 20:30, 45 min planned, never under 30 min",
      ].join("\n")
    );
  });

  it("says how to add settings before a seed is applied", async () => {
    expect(await send("/settings")).toBe(
      "No settings yet. Apply a seed file to add them (see the README)."
    );
  });
});

describe("/help", () => {
  it.each(["/help", "/start"])("%s lists the commands", async (command) => {
    expect(await send(command)).toBe(
      [
        "/today: today's plan, hour by hour",
        "/week: this week's plan, day by day",
        "/goals: your goals and how they're spread over the week",
        "/settings: timezone, review time, and sleep and meal minimums",
        "/strain: today's WHOOP strain against the goal; /strain 12.4 sets today's target",
        "/whoop: connect WHOOP",
        "",
        "Anything else is echoed back for now.",
      ].join("\n")
    );
  });
});

it("still echoes text that isn't a command", async () => {
  expect(await send("goals please")).toBe("Echo: goals please");
});
