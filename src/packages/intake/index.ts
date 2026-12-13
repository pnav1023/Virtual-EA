import { calendarCommand, type CalendarSetup } from "../calendar/index.js";
import { formatGoals, formatSettings, loadGoalConfig } from "../goals/index.js";
import { parseUpdate, type TelegramClient } from "../messaging/index.js";
import { showToday, showWeek } from "../plans/index.js";
import {
  appendAudit,
  claimTelegramUpdate,
  ensureUser,
  inTransaction,
  recordOutboundMessage,
  saveMessage,
  type Db,
  type Tx,
} from "../store/index.js";

export type IntakeDeps = {
  db: Db;
  telegram: TelegramClient;
  allowedUserId: number;
  calendar: CalendarSetup;
  now: () => Date;
};

export type IntakeOutcome = "replied" | "duplicate" | "rejected" | "ignored";

const NON_TEXT_REPLY = "I can only read text messages for now.";

const HELP_TEXT = [
  "/today: today's plan, hour by hour",
  "/week: this week's plan, day by day",
  "/goals: your goals and how they're spread over the week",
  "/settings: timezone, review time, and sleep and meal minimums",
  "/calendar: connect Google Calendar, or see how its sync is going",
  "",
  "Anything else is echoed back for now.",
].join("\n");

/**
 * Handles one Telegram update that already passed the webhook secret check.
 * The claim, the stored messages, the audit rows and the reply happen in one
 * transaction: if the reply fails, nothing is recorded and Telegram's retry
 * processes the update again.
 */
export async function handleTelegramUpdate(
  deps: IntakeDeps,
  body: unknown
): Promise<IntakeOutcome> {
  const update = parseUpdate(body);
  if (update.kind === "ignored") return "ignored";
  const msg = update.message;

  if (msg.fromId !== deps.allowedUserId || msg.chatType !== "private") {
    return "rejected";
  }

  return inTransaction(deps.db, async (tx) => {
    const userId = await ensureUser(tx, msg.fromId);
    if (!(await claimTelegramUpdate(tx, msg.updateId, userId))) {
      return "duplicate";
    }

    await saveMessage(tx, {
      userId,
      direction: "inbound",
      chatId: msg.chatId,
      text: msg.text,
      telegramUpdateId: msg.updateId,
    });
    await appendAudit(tx, {
      userId,
      actor: "user_via_telegram",
      action: "message_received",
      details: { updateId: msg.updateId },
    });

    const { text: reply, kind } = await replyTo(
      tx,
      userId,
      msg.text,
      deps.calendar,
      deps.now()
    );
    await deps.telegram.sendMessage(msg.chatId, reply);

    await recordOutboundMessage(tx, {
      userId,
      chatId: msg.chatId,
      text: reply,
      actor: "assistant",
      kind,
      telegramUpdateId: msg.updateId,
      details: { updateId: msg.updateId },
    });
    return "replied";
  });
}

async function replyTo(
  tx: Tx,
  userId: number,
  text: string | null,
  calendar: CalendarSetup,
  now: Date
): Promise<{ text: string; kind: string }> {
  if (text === null) return { text: NON_TEXT_REPLY, kind: "echo" };
  const command = commandName(text);
  switch (command) {
    case "goals":
    case "settings": {
      const format = command === "goals" ? formatGoals : formatSettings;
      return { text: format(await loadGoalConfig(tx, userId)), kind: command };
    }
    case "today":
      return { text: await showToday(tx, userId, now), kind: "today" };
    case "week":
      return { text: await showWeek(tx, userId, now), kind: "week" };
    case "calendar":
      return {
        text: await calendarCommand(tx, userId, calendar, now),
        kind: "calendar",
      };
    case "help":
    case "start":
      return { text: HELP_TEXT, kind: "help" };
    default:
      return { text: `Echo: ${text}`, kind: "echo" };
  }
}

/** "/goals@my_bot extra" is the command "goals"; text that isn't a command is null. */
function commandName(text: string): string | null {
  const match = /^\/([a-z_]+)(?:@\w+)?(?:\s|$)/i.exec(text.trim());
  return match?.[1]?.toLowerCase() ?? null;
}
