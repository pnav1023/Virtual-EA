import { formatGoals, formatSettings, loadGoalConfig } from "../goals/index.js";
import { parseUpdate, type TelegramClient } from "../messaging/index.js";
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
};

export type IntakeOutcome = "replied" | "duplicate" | "rejected" | "ignored";

const NON_TEXT_REPLY = "I can only read text messages for now.";

const HELP_TEXT = [
  "/goals: your goals and how they're spread over the week",
  "/settings: timezone, review time, and sleep and meal minimums",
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

    const { text: reply, kind } = await replyTo(tx, userId, msg.text);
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
  text: string | null
): Promise<{ text: string; kind: string }> {
  if (text === null) return { text: NON_TEXT_REPLY, kind: "echo" };
  switch (commandName(text)) {
    case "goals":
      return {
        text: formatGoals(await loadGoalConfig(tx, userId)),
        kind: "goals",
      };
    case "settings":
      return {
        text: formatSettings(await loadGoalConfig(tx, userId)),
        kind: "settings",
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
