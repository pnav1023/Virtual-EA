import { inTransaction, type Db } from "../../store/index.js";
import {
  lockWhoopConnection,
  setWhoopStatus,
  updateWhoopTokens,
} from "../../store/whoop.js";
import { WhoopAuthError, type WhoopClient } from "./types.js";

// Refresh a little early so a token never expires mid-sync.
const REFRESH_MARGIN_MS = 5 * 60_000;

export type AccessToken =
  | { kind: "ok"; token: string }
  | { kind: "not_connected" }
  | { kind: "needs_reconnect"; justLost: boolean };

/**
 * A valid access token, refreshing it if needed. WHOOP rotates refresh
 * tokens: each refresh invalidates the old pair, so two concurrent refreshes
 * would lose the connection. The connection row stays locked from reading the
 * refresh token until the new pair is stored, so only one caller refreshes;
 * the others wait and then find the new token.
 */
export async function whoopAccessToken(
  db: Db,
  client: WhoopClient,
  userId: number,
  now: Date
): Promise<AccessToken> {
  return inTransaction(db, async (tx) => {
    const conn = await lockWhoopConnection(tx, userId);
    if (!conn) return { kind: "not_connected" };
    if (conn.status === "needs_reconnect") {
      return { kind: "needs_reconnect", justLost: false };
    }
    if (conn.expiresAt.getTime() - REFRESH_MARGIN_MS > now.getTime()) {
      return { kind: "ok", token: conn.accessToken };
    }
    try {
      const t = await client.refresh(conn.refreshToken);
      await updateWhoopTokens(
        tx,
        userId,
        {
          accessToken: t.accessToken,
          refreshToken: t.refreshToken,
          expiresAt: new Date(now.getTime() + t.expiresInSeconds * 1000),
          scope: t.scope || conn.scope,
        },
        now
      );
      return { kind: "ok", token: t.accessToken };
    } catch (error) {
      if (!(error instanceof WhoopAuthError)) throw error;
      const justLost = await setWhoopStatus(tx, userId, "needs_reconnect", now);
      return { kind: "needs_reconnect", justLost };
    }
  });
}
