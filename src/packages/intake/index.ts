import { parseUpdate, type TelegramClient } from "../messaging/index.js";
import {
  appendAudit,
  claimTelegramUpdate,
  ensureUser,
  inTransaction,
  saveMessage,
  type Db,
} from "../store/index.js";

export type IntakeDeps = {
  db: Db;
  telegram: TelegramClient;
  allowedUserId: number;
};

export type IntakeOutcome = "replied" | "duplicate" | "rejected" | "ignored";

const NON_TEXT_REPLY = "I can only read text messages for now.";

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

    const reply = msg.text === null ? NON_TEXT_REPLY : `Echo: ${msg.text}`;
    await deps.telegram.sendMessage(msg.chatId, reply);

    await saveMessage(tx, {
      userId,
      direction: "outbound",
      chatId: msg.chatId,
      text: reply,
      telegramUpdateId: msg.updateId,
    });
    await appendAudit(tx, {
      userId,
      actor: "assistant",
      action: "message_sent",
      details: { updateId: msg.updateId, kind: "echo" },
    });
    return "replied";
  });
}
