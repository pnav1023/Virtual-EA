import type { TelegramClient } from "../messaging/index.js";
import {
  appendAudit,
  claimJobRun,
  ensureUser,
  inTransaction,
  saveMessage,
  type Db,
} from "../store/index.js";
import { localDateTime } from "./lib/local-time.js";

export type NightlyPingDeps = {
  db: Db;
  telegram: TelegramClient;
  telegramUserId: number;
  timezone: string;
  /** Local wall-clock time, HH:MM. */
  pingTime: string;
};

export type NightlyPingOutcome = "sent" | "too_early" | "already_sent";

const PING_TEXT = "Nightly ping: the assistant is running.";

/**
 * Sends the nightly ping once per local day, on the first run at or after the
 * configured local time. The scheduler runs this every 15 minutes, which keeps
 * it correct across daylight saving changes and catches up after a missed run.
 * The claim and the send share a transaction, so a failed send is retried on
 * the next run.
 */
export async function runNightlyPing(
  deps: NightlyPingDeps,
  now: Date
): Promise<NightlyPingOutcome> {
  const local = localDateTime(now, deps.timezone);
  // HH:MM strings compare correctly as text.
  if (local.time < deps.pingTime) return "too_early";

  return inTransaction(deps.db, async (tx) => {
    const userId = await ensureUser(tx, deps.telegramUserId);
    if (!(await claimJobRun(tx, userId, "nightly_ping", local.date))) {
      return "already_sent";
    }
    // In a private chat the chat id equals the user's id.
    await deps.telegram.sendMessage(deps.telegramUserId, PING_TEXT);
    await saveMessage(tx, {
      userId,
      direction: "outbound",
      chatId: deps.telegramUserId,
      text: PING_TEXT,
    });
    await appendAudit(tx, {
      userId,
      actor: "system",
      action: "message_sent",
      details: { kind: "nightly_ping", localDate: local.date },
    });
    return "sent";
  });
}
