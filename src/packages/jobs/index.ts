import { loadGoalConfig } from "../goals/index.js";
import type { TelegramClient } from "../messaging/index.js";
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
