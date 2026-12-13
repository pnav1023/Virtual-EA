import type { TokenCipher } from "../../encryption/index.js";
import { appendAudit, inTransaction, type Db } from "../../store/index.js";
import {
  lockGoogleConnection,
  markGoogleNeedsReconnect,
  updateGoogleConnection,
  type SealedGoogleTokens,
} from "../../store/calendar.js";
import { GoogleAuthError, type GoogleCalendarClient } from "./types.js";

// Refresh a little early so a token never expires mid-sync.
const REFRESH_MARGIN_MS = 5 * 60_000;

const CALENDAR_SUMMARY = "Virtual EA";
const CALENDAR_DESCRIPTION =
  "Your week as planned by Virtual EA. The assistant keeps this calendar up to date.";

type PlainTokens = Omit<SealedGoogleTokens, "accessToken" | "refreshToken"> & {
  accessToken: string;
  refreshToken: string;
};

const context = (userId: number, which: "access_token" | "refresh_token") =>
  `google:${userId}:${which}`;

export function sealTokens(
  cipher: TokenCipher,
  userId: number,
  t: PlainTokens
): SealedGoogleTokens {
  return {
    ...t,
    accessToken: cipher.seal(t.accessToken, context(userId, "access_token")),
    refreshToken: cipher.seal(t.refreshToken, context(userId, "refresh_token")),
  };
}

export type CalendarAccess =
  | { kind: "ok"; token: string; calendarId: string }
  | { kind: "not_connected" }
  | { kind: "needs_reconnect"; justLost: boolean };

/**
 * A valid access token and the managed calendar, refreshing the token and
 * creating the calendar when needed. The connection row stays locked while
 * that happens, so concurrent syncs never create two calendars.
 */
export async function calendarAccess(
  deps: { db: Db; google: GoogleCalendarClient; cipher: TokenCipher },
  userId: number,
  timeZone: string,
  now: Date
): Promise<CalendarAccess> {
  return inTransaction(deps.db, async (tx) => {
    const conn = await lockGoogleConnection(tx, userId);
    if (!conn) return { kind: "not_connected" };
    if (conn.status === "needs_reconnect") {
      return { kind: "needs_reconnect", justLost: false };
    }

    let token: string;
    if (conn.expiresAt.getTime() - REFRESH_MARGIN_MS > now.getTime()) {
      token = deps.cipher.open(
        conn.accessToken,
        context(userId, "access_token")
      );
    } else {
      const refreshToken = deps.cipher.open(
        conn.refreshToken,
        context(userId, "refresh_token")
      );
      try {
        const t = await deps.google.refresh(refreshToken);
        token = t.accessToken;
        await updateGoogleConnection(
          tx,
          userId,
          sealTokens(deps.cipher, userId, {
            accessToken: t.accessToken,
            refreshToken: t.refreshToken ?? refreshToken,
            expiresAt: new Date(now.getTime() + t.expiresInSeconds * 1000),
            scope: t.scope || conn.scope,
          }),
          now
        );
      } catch (error) {
        if (!(error instanceof GoogleAuthError)) throw error;
        const justLost = await markGoogleNeedsReconnect(tx, userId, now);
        if (justLost) {
          await appendAudit(tx, {
            userId,
            actor: "system",
            action: "google_calendar_lost",
            details: { reason: error.message },
          });
        }
        return { kind: "needs_reconnect", justLost };
      }
    }

    let calendarId = conn.calendarId;
    if (!calendarId) {
      calendarId = await deps.google.createCalendar(token, {
        summary: CALENDAR_SUMMARY,
        description: CALENDAR_DESCRIPTION,
        timeZone,
      });
      await updateGoogleConnection(tx, userId, { calendarId }, now);
      await appendAudit(tx, {
        userId,
        actor: "system",
        action: "managed_calendar_created",
        details: {},
      });
    }
    return { kind: "ok", token, calendarId };
  });
}

/** Makes the next sync refresh the access token first. */
export async function expireAccessToken(
  db: Db,
  userId: number,
  now: Date
): Promise<void> {
  await inTransaction(db, (tx) =>
    updateGoogleConnection(tx, userId, { expiresAt: now }, now)
  );
}
