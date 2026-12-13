import { loadGoalConfig } from "../goals/index.js";
import type { TelegramClient } from "../messaging/index.js";
import { planNextWeek } from "../plans/index.js";
import {
  claimJobRun,
  ensureUser,
  inTransaction,
  recordOutboundMessage,
  type Db,
} from "../store/index.js";
import { localDateTime } from "./lib/local-time.js";

export type NightlyPingDeps = {
  db: Db;
  telegram: TelegramClient;
  telegramUserId: number;
  /** Used until settings are applied from a seed; then its timezone wins. */
  timezone: string;
  /** Local wall-clock time, HH:MM. Used until settings give a review time. */
  pingTime: string;
};

export type NightlyPingOutcome = "sent" | "too_early" | "already_sent";

const PING_TEXT = "Nightly ping: the assistant is running.";

/**
 * Sends the nightly ping once per local day, on the first run at or after the
 * review time in the user's timezone. The scheduler runs this every 15 minutes, which keeps
 * it correct across daylight saving changes and catches up after a missed run.
 * The claim and the send share a transaction, so a failed send is retried on
 * the next run.
 */
export async function runNightlyPing(
  deps: NightlyPingDeps,
  now: Date
): Promise<NightlyPingOutcome> {
  return inTransaction(deps.db, async (tx) => {
    const userId = await ensureUser(tx, deps.telegramUserId);
    const settings = (await loadGoalConfig(tx, userId))?.settings;
    const local = localDateTime(now, settings?.timezone ?? deps.timezone);
    // HH:MM strings compare correctly as text.
    if (local.time < (settings?.reviewTime ?? deps.pingTime)) {
      return "too_early";
    }
    if (!(await claimJobRun(tx, userId, "nightly_ping", local.date))) {
      return "already_sent";
    }
    // In a private chat the chat id equals the user's id.
    await deps.telegram.sendMessage(deps.telegramUserId, PING_TEXT);
    await recordOutboundMessage(tx, {
      userId,
      chatId: deps.telegramUserId,
      text: PING_TEXT,
      actor: "system",
      kind: "nightly_ping",
      details: { localDate: local.date },
    });
    return "sent";
  });
}

export type WeeklyPlanDeps = {
  db: Db;
  telegram: TelegramClient;
  telegramUserId: number;
};

export type WeeklyPlanOutcome =
  "sent" | "not_due" | "already_planned" | "no_settings";

/**
 * Plans next Monday to Sunday and sends it, once per week, on the first run
 * at or after the review time on Sunday in the user's timezone. Like the
 * nightly ping it runs every 15 minutes, and the claim, the plan and the
 * send share a transaction, so a failure is retried on the next run.
 */
export async function runWeeklyPlan(
  deps: WeeklyPlanDeps,
  now: Date
): Promise<WeeklyPlanOutcome> {
  return inTransaction(deps.db, async (tx) => {
    const userId = await ensureUser(tx, deps.telegramUserId);
    const settings = (await loadGoalConfig(tx, userId))?.settings;
    if (!settings) return "no_settings";
    const local = localDateTime(now, settings.timezone);
    const sunday = new Date(`${local.date}T00:00:00Z`).getUTCDay() === 0;
    if (!sunday || local.time < settings.reviewTime) return "not_due";
    if (!(await claimJobRun(tx, userId, "weekly_plan", local.date))) {
      return "already_planned";
    }
    const text = await planNextWeek(tx, userId, now);
    if (text === null) return "no_settings";
    await deps.telegram.sendMessage(deps.telegramUserId, text);
    await recordOutboundMessage(tx, {
      userId,
      chatId: deps.telegramUserId,
      text,
      actor: "system",
      kind: "weekly_plan",
      details: { sunday: local.date },
    });
    return "sent";
  });
}
