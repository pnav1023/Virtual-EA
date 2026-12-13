import { expect } from "vitest";
import {
  runWhoopSync,
  type WhoopCycle,
  type WhoopRecovery,
  type WhoopWorkout,
} from "../../src/packages/whoop/index.js";
import { ALLOWED_USER_ID, WEBHOOK_SECRET, textUpdate } from "./harness.js";
import type { useHarness } from "./harness.js";

type Ctx = ReturnType<typeof useHarness>;

let nextUpdateId = 9000;

/** Sends a text message through the webhook and returns the bot's reply. */
export async function send(
  ctx: Ctx,
  text: string,
  nowIso?: string
): Promise<string> {
  if (nowIso) ctx.now = new Date(nowIso);
  const before = ctx.telegram.sent.length;
  const res = await ctx.app.inject({
    method: "POST",
    url: "/telegram/webhook",
    headers: { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
    payload: textUpdate({ updateId: nextUpdateId++, text }),
  });
  expect(res.statusCode).toBe(200);
  expect(ctx.telegram.sent.length).toBe(before + 1);
  return ctx.telegram.sent.at(-1)?.text ?? "";
}

/** Opens the WHOOP callback the way the browser would after consent. */
export function openCallback(ctx: Ctx, query: Record<string, string>) {
  return ctx.app.inject({
    method: "GET",
    url: `/whoop/callback?${new URLSearchParams(query).toString()}`,
  });
}

/** Connects WHOOP through /whoop and the callback, as he would. */
export async function connectWhoop(ctx: Ctx, nowIso: string): Promise<void> {
  const reply = await send(ctx, "/whoop", nowIso);
  const link = new URL(reply.split("\n").at(-1) ?? "");
  const state = link.searchParams.get("state") ?? "";
  const res = await openCallback(ctx, {
    code: ctx.whoop.validCode,
    state,
  });
  expect(res.statusCode).toBe(200);
}

export function sync(ctx: Ctx, nowIso: string) {
  return runWhoopSync(
    {
      db: ctx.db,
      whoop: ctx.whoop,
      telegram: ctx.telegram,
      telegramUserId: ALLOWED_USER_ID,
    },
    new Date(nowIso)
  );
}

// New York, Sunday Dec 13 and Monday Dec 14, 2026. WHOOP days start when he
// falls asleep: 23:00 on Saturday, 23:30 on Sunday.
export const sundayCycle: WhoopCycle = {
  id: "1001",
  start: new Date("2026-12-13T04:00:00Z"),
  end: new Date("2026-12-14T04:30:00Z"),
  timezoneOffset: "-05:00",
  scoreState: "SCORED",
  strain: 11.0,
  kilojoule: 9800,
};

export const mondayCycle: WhoopCycle = {
  id: "1002",
  start: new Date("2026-12-14T04:30:00Z"),
  end: null,
  timezoneOffset: "-05:00",
  scoreState: "SCORED",
  strain: 4.0,
  kilojoule: 3100,
};

export function recovery(cycleId: string, score: number): WhoopRecovery {
  return {
    cycleId,
    sleepId: `sleep-${cycleId}`,
    scoreState: "SCORED",
    recoveryScore: score,
    userCalibrating: false,
    restingHeartRate: 52,
    hrvRmssdMilli: 61.5,
  };
}

export const mondayRun: WhoopWorkout = {
  id: "0b6f1d3e-6f0c-4a52-9a0e-6c1b2b1c0001",
  // 07:10-07:50 in New York.
  start: new Date("2026-12-14T12:10:00Z"),
  end: new Date("2026-12-14T12:50:00Z"),
  timezoneOffset: "-05:00",
  sportName: "running",
  scoreState: "SCORED",
  strain: 7.2,
  kilojoule: 1400,
  averageHeartRate: 148,
  maxHeartRate: 171,
  distanceMeter: 7000,
};
