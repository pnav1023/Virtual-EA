import { randomInt } from "node:crypto";
import type { TelegramClient } from "../../messaging/index.js";
import {
  appendAudit,
  inTransaction,
  recordOutboundMessage,
  type Db,
  type Tx,
} from "../../store/index.js";
import {
  consumeWhoopOauthState,
  createWhoopOauthState,
  saveWhoopConnection,
} from "../../store/whoop.js";
import { AUTHORIZE_URL, WHOOP_SCOPES } from "./api.js";
import { WhoopAuthError, type WhoopApp, type WhoopClient } from "./types.js";

const STATE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
// WHOOP requires a state of exactly eight characters.
const STATE_LENGTH = 8;
const STATE_TTL_MS = 15 * 60_000;

/** A one-time WHOOP consent link for this user, valid for 15 minutes. */
export async function startWhoopConnect(
  tx: Tx,
  userId: number,
  app: WhoopApp,
  now: Date
): Promise<string> {
  let state = "";
  for (let i = 0; i < STATE_LENGTH; i++) {
    state += STATE_ALPHABET[randomInt(STATE_ALPHABET.length)];
  }
  await createWhoopOauthState(tx, {
    state,
    userId,
    expiresAt: new Date(now.getTime() + STATE_TTL_MS),
  });
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: "code",
    scope: WHOOP_SCOPES,
    state,
  }).toString();
  return url.toString();
}

export type ConnectDeps = {
  db: Db;
  whoop: WhoopClient;
  telegram: TelegramClient;
  telegramUserId: number;
};

export type ConnectOutcome =
  "connected" | "invalid_state" | "denied" | "code_rejected";

const CONNECTED_TEXT = [
  "WHOOP is connected. I'll read your cycles, recovery and workouts every 30 minutes.",
  "Once WHOOP scores your recovery each morning, I'll ask for the strain target the WHOOP app shows.",
].join("\n\n");

/**
 * Finishes the consent started by `startWhoopConnect`: the state is spent
 * first, so a link works once, then the code is exchanged for tokens.
 */
export async function completeWhoopConnect(
  deps: ConnectDeps,
  query: { code?: string; state?: string; error?: string },
  now: Date
): Promise<ConnectOutcome> {
  const userId = query.state
    ? await inTransaction(deps.db, (tx) =>
        consumeWhoopOauthState(tx, query.state as string, now)
      )
    : null;
  if (userId === null) return "invalid_state";
  if (query.error || !query.code) return "denied";

  let tokens;
  try {
    tokens = await deps.whoop.exchangeCode(query.code);
  } catch (error) {
    if (error instanceof WhoopAuthError) return "code_rejected";
    throw error;
  }

  await inTransaction(deps.db, async (tx) => {
    await saveWhoopConnection(
      tx,
      userId,
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: new Date(now.getTime() + tokens.expiresInSeconds * 1000),
        scope: tokens.scope,
      },
      now
    );
    await appendAudit(tx, {
      userId,
      actor: "user_via_telegram",
      action: "whoop_connected",
      details: { scope: tokens.scope },
    });
  });

  // The code is spent, so the tokens are kept even if Telegram is down; the
  // browser page already says WHOOP is connected.
  await inTransaction(deps.db, async (tx) => {
    await deps.telegram.sendMessage(deps.telegramUserId, CONNECTED_TEXT);
    await recordOutboundMessage(tx, {
      userId,
      chatId: deps.telegramUserId,
      text: CONNECTED_TEXT,
      actor: "assistant",
      kind: "whoop_connected",
    });
  }).catch(() => undefined);
  return "connected";
}
