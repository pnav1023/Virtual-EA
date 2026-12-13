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
import {
  answerStrainQuestion,
  strainCommand,
  strainProgress,
  whoopCommand,
  type WhoopSetup,
} from "../whoop/index.js";

export type IntakeDeps = {
  db: Db;
  telegram: TelegramClient;
  allowedUserId: number;
  whoop: WhoopSetup;
  now: () => Date;
};

export type IntakeOutcome = "replied" | "duplicate" | "rejected" | "ignored";

const NON_TEXT_REPLY = "I can only read text messages for now.";

const HELP_TEXT = [
  "/today: today's plan, hour by hour",
  "/week: this week's plan, day by day",
  "/goals: your goals and how they're spread over the week",
  "/settings: timezone, review time, and sleep and meal minimums",
  "/strain: today's WHOOP strain against the goal; /strain 12.4 sets today's target",
  "/whoop: connect WHOOP",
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
      deps.whoop,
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
  whoop: WhoopSetup,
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
    case "today": {
      const plan = await showToday(tx, userId, now);
      const strain = await strainProgress(tx, userId);
      return { text: withSection(plan, strain), kind: "today" };
    }
    case "strain":
      return {
        text: await strainCommand(tx, userId, commandArgs(text), now),
        kind: "strain",
      };
    case "whoop":
      return {
        text: await whoopCommand(tx, userId, whoop, now),
        kind: "whoop",
      };
    case "week":
      return { text: await showWeek(tx, userId, now), kind: "week" };
    case "help":
    case "start":
      return { text: HELP_TEXT, kind: "help" };
    default: {
      const answer =
        command === null
          ? await answerStrainQuestion(tx, userId, text, now)
          : null;
      if (answer) return { text: answer, kind: "strain_target" };
      return { text: `Echo: ${text}`, kind: "echo" };
    }
  }
}

/** Puts a section before the reply's last paragraph, which is the next action. */
function withSection(reply: string, section: string | null): string {
  if (!section) return reply;
  const paragraphs = reply.split("\n\n");
  if (paragraphs.length < 2) return `${reply}\n\n${section}`;
  paragraphs.splice(-1, 0, section);
  return paragraphs.join("\n\n");
}

function commandArgs(text: string): string {
  return text.trim().replace(/^\/\S+\s*/, "");
}

/** "/goals@my_bot extra" is the command "goals"; text that isn't a command is null. */
function commandName(text: string): string | null {
  const match = /^\/([a-z_]+)(?:@\w+)?(?:\s|$)/i.exec(text.trim());
  return match?.[1]?.toLowerCase() ?? null;
}
