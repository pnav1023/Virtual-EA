import { randomBytes } from "node:crypto";
import type { TokenCipher } from "../../encryption/index.js";
import type { TelegramClient } from "../../messaging/index.js";
import {
  appendAudit,
  inTransaction,
  recordOutboundMessage,
  type Db,
  type Tx,
} from "../../store/index.js";
import {
  consumeGoogleOauthState,
  createGoogleOauthState,
  resetCalendarEvents,
  saveGoogleConnection,
} from "../../store/calendar.js";
import { CALENDAR_SCOPE } from "./google-api.js";
import { sealTokens } from "./tokens.js";
import { GoogleAuthError, type GoogleCalendarClient } from "./types.js";

const STATE_TTL_MS = 15 * 60_000;

/** A one-time Google consent link for this user, valid for 15 minutes. */
export async function startCalendarConnect(
  tx: Tx,
  userId: number,
  google: GoogleCalendarClient,
  now: Date
): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  await createGoogleOauthState(tx, {
    state,
    userId,
    expiresAt: new Date(now.getTime() + STATE_TTL_MS),
  });
  return google.authorizeUrl(state);
}

export type CalendarConnectDeps = {
  db: Db;
  google: GoogleCalendarClient;
  cipher: TokenCipher;
  telegram: TelegramClient;
  telegramUserId: number;
};

export type CalendarConnectOutcome =
  "connected" | "invalid_state" | "denied" | "code_rejected" | "missing_scope";

const CONNECTED_TEXT = [
  'Google Calendar is connected. I\'m putting your plan on a new calendar named "Virtual EA"; your other calendars stay untouched.',
  "It follows every change to the plan within 15 minutes. /calendar shows how the sync is going.",
].join("\n\n");

/**
 * Finishes the consent started by `startCalendarConnect`: the state is spent
 * first, so a link works once, then the code is exchanged for tokens, which
 * are stored sealed.
 */
export async function completeCalendarConnect(
  deps: CalendarConnectDeps,
  query: { code?: string; state?: string; error?: string },
  now: Date
): Promise<CalendarConnectOutcome> {
  const state = query.state;
  const userId = state
    ? await inTransaction(deps.db, (tx) =>
        consumeGoogleOauthState(tx, state, now)
      )
    : null;
  if (userId === null) return "invalid_state";
  if (query.error || !query.code) return "denied";

  let tokens;
  try {
    tokens = await deps.google.exchangeCode(query.code);
  } catch (error) {
    if (error instanceof GoogleAuthError) return "code_rejected";
    throw error;
  }
  // Google's consent screen lets him untick scopes.
  if (!tokens.scope.split(" ").includes(CALENDAR_SCOPE)) {
    return "missing_scope";
  }
  if (!tokens.refreshToken) return "code_rejected";
  const refreshToken = tokens.refreshToken;

  await inTransaction(deps.db, async (tx) => {
    await saveGoogleConnection(
      tx,
      userId,
      sealTokens(deps.cipher, userId, {
        accessToken: tokens.accessToken,
        refreshToken,
        expiresAt: new Date(now.getTime() + tokens.expiresInSeconds * 1000),
        scope: tokens.scope,
      }),
      now
    );
    // It may be another Google account: every future event is pushed again,
    // which leaves a calendar that already has them unchanged.
    await resetCalendarEvents(tx, userId, now);
    await appendAudit(tx, {
      userId,
      actor: "user_via_telegram",
      action: "google_calendar_connected",
      details: { scope: tokens.scope },
    });
  });

  // The code is spent, so the tokens are kept even if Telegram is down; the
  // browser page already says the calendar is connected.
  await inTransaction(deps.db, async (tx) => {
    await deps.telegram.sendMessage(deps.telegramUserId, CONNECTED_TEXT);
    await recordOutboundMessage(tx, {
      userId,
      chatId: deps.telegramUserId,
      text: CONNECTED_TEXT,
      actor: "assistant",
      kind: "google_calendar_connected",
    });
  }).catch(() => undefined);
  return "connected";
}
