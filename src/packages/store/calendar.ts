import { sql } from "kysely";
import type {
  CalendarSyncState,
  GoogleConnectionStatus,
} from "./lib/schema.js";
import type { Tx } from "./index.js";

export type {
  CalendarSyncState,
  GoogleConnectionStatus,
} from "./lib/schema.js";

export async function createGoogleOauthState(
  tx: Tx,
  s: { state: string; userId: number; expiresAt: Date }
): Promise<void> {
  await tx
    .insertInto("google_oauth_states")
    .values({ state: s.state, user_id: s.userId, expires_at: s.expiresAt })
    .execute();
}

/**
 * Spends a consent state: returns its user if it exists and hasn't expired,
 * and deletes it either way, so each link works once.
 */
export async function consumeGoogleOauthState(
  tx: Tx,
  state: string,
  now: Date
): Promise<number | null> {
  const row = await tx
    .deleteFrom("google_oauth_states")
    .where("state", "=", state)
    .returning(["user_id", "expires_at"])
    .executeTakeFirst();
  await tx
    .deleteFrom("google_oauth_states")
    .where("expires_at", "<=", now)
    .execute();
  if (!row || row.expires_at.getTime() <= now.getTime()) return null;
  return row.user_id;
}

/** Tokens as stored: sealed by the caller, never plaintext. */
export type SealedGoogleTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  scope: string;
};

export type StoredGoogleConnection = SealedGoogleTokens & {
  status: GoogleConnectionStatus;
  calendarId: string | null;
  syncNoticeSent: boolean;
};

/**
 * Stores a fresh consent. A reconnect replaces the tokens and keeps the
 * managed calendar, so the same Google account gets no second calendar.
 */
export async function saveGoogleConnection(
  tx: Tx,
  userId: number,
  tokens: SealedGoogleTokens,
  now: Date
): Promise<void> {
  const values = {
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    expires_at: tokens.expiresAt,
    scope: tokens.scope,
    status: "connected" as const,
    sync_notice_sent: false,
    updated_at: now,
  };
  await tx
    .insertInto("google_connections")
    .values({ ...values, user_id: userId, connected_at: now })
    .onConflict((oc) =>
      oc.column("user_id").doUpdateSet({ ...values, connected_at: now })
    )
    .execute();
}

/**
 * The connection, locked until the transaction ends: whoever holds it is the
 * only one refreshing the token or creating the managed calendar.
 */
export async function lockGoogleConnection(
  tx: Tx,
  userId: number
): Promise<StoredGoogleConnection | null> {
  return readConnection(tx, userId, true);
}

export async function getGoogleConnection(
  tx: Tx,
  userId: number
): Promise<StoredGoogleConnection | null> {
  return readConnection(tx, userId, false);
}

async function readConnection(
  tx: Tx,
  userId: number,
  lock: boolean
): Promise<StoredGoogleConnection | null> {
  let query = tx
    .selectFrom("google_connections")
    .where("user_id", "=", userId)
    .selectAll();
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) return null;
  return {
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    expiresAt: row.expires_at,
    scope: row.scope,
    status: row.status,
    calendarId: row.calendar_id,
    syncNoticeSent: row.sync_notice_sent,
  };
}

export async function updateGoogleConnection(
  tx: Tx,
  userId: number,
  patch: Partial<StoredGoogleConnection>,
  now: Date
): Promise<void> {
  await tx
    .updateTable("google_connections")
    .set({
      access_token: patch.accessToken,
      refresh_token: patch.refreshToken,
      expires_at: patch.expiresAt,
      scope: patch.scope,
      status: patch.status,
      calendar_id: patch.calendarId,
      sync_notice_sent: patch.syncNoticeSent,
      updated_at: now,
    })
    .where("user_id", "=", userId)
    .execute();
}

/** Marks the connection lost. Returns true only for the call that lost it. */
export async function markGoogleNeedsReconnect(
  tx: Tx,
  userId: number,
  now: Date
): Promise<boolean> {
  const row = await tx
    .updateTable("google_connections")
    .set({ status: "needs_reconnect", updated_at: now })
    .where("user_id", "=", userId)
    .where("status", "=", "connected")
    .returning("user_id")
    .executeTakeFirst();
  return row !== undefined;
}

export type CalendarEventRow = {
  id: number;
  blockId: string;
  eventId: string;
  body: Record<string, unknown> | null;
  bodyHash: string | null;
  startsAt: Date | null;
  syncedHash: string | null;
  syncedStartsAt: Date | null;
  state: CalendarSyncState;
  attempts: number;
};

/** Rows for these blocks, plus every row whose event is wanted in the future. */
export async function calendarEventsToStage(
  tx: Tx,
  userId: number,
  blockIds: string[],
  now: Date
): Promise<CalendarEventRow[]> {
  const rows = await tx
    .selectFrom("calendar_events")
    .where("user_id", "=", userId)
    .where((eb) =>
      eb.or([
        eb("starts_at", ">", now),
        ...(blockIds.length > 0 ? [eb("block_id", "in", blockIds)] : []),
      ])
    )
    .selectAll()
    .execute();
  return rows.map(toEventRow);
}

/** Writes what one event should be and its sync status. */
export async function stageCalendarEvent(
  tx: Tx,
  userId: number,
  e: {
    blockId: string;
    eventId: string;
    body: Record<string, unknown> | null;
    bodyHash: string | null;
    startsAt: Date | null;
    state: CalendarSyncState;
  },
  now: Date
): Promise<void> {
  const values = {
    body: JSON.stringify(e.body),
    body_hash: e.bodyHash,
    starts_at: e.startsAt,
    state: e.state,
    attempts: 0,
    next_attempt_at: e.state === "pending" ? now : null,
    last_error: null,
    updated_at: now,
  };
  await tx
    .insertInto("calendar_events")
    .values({
      ...values,
      user_id: userId,
      block_id: e.blockId,
      event_id: e.eventId,
    })
    .onConflict((oc) => oc.columns(["user_id", "block_id"]).doUpdateSet(values))
    .execute();
}

/** Ids of events waiting to be pushed whose retry time has come. */
export async function dueCalendarEvents(
  tx: Tx,
  userId: number,
  now: Date
): Promise<number[]> {
  const rows = await tx
    .selectFrom("calendar_events")
    .where("user_id", "=", userId)
    .where("state", "in", ["pending", "retrying"])
    .where("next_attempt_at", "<=", now)
    .orderBy(sql`coalesce(starts_at, synced_starts_at)`)
    .orderBy("id")
    .select("id")
    .execute();
  return rows.map((r) => r.id);
}

/**
 * Locks one due event for pushing. Null if another sync holds it or it is no
 * longer due, so concurrent syncs never push the same event twice.
 */
export async function lockDueCalendarEvent(
  tx: Tx,
  id: number,
  now: Date
): Promise<CalendarEventRow | null> {
  const row = await tx
    .selectFrom("calendar_events")
    .where("id", "=", id)
    .where("state", "in", ["pending", "retrying"])
    .where("next_attempt_at", "<=", now)
    .forUpdate()
    .skipLocked()
    .selectAll()
    .executeTakeFirst();
  return row ? toEventRow(row) : null;
}

export async function markCalendarEventSynced(
  tx: Tx,
  id: number,
  synced: { eventId: string; hash: string | null; startsAt: Date | null },
  now: Date
): Promise<void> {
  await tx
    .updateTable("calendar_events")
    .set({
      event_id: synced.eventId,
      synced_hash: synced.hash,
      synced_starts_at: synced.startsAt,
      state: "synced",
      attempts: 0,
      next_attempt_at: null,
      last_error: null,
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
}

export async function markCalendarEventFailed(
  tx: Tx,
  id: number,
  f: { attempts: number; nextAttemptAt: Date; error: string },
  now: Date
): Promise<void> {
  await tx
    .updateTable("calendar_events")
    .set({
      state: "retrying",
      attempts: f.attempts,
      next_attempt_at: f.nextAttemptAt,
      last_error: f.error,
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
}

/** `cleared`: the event was removed from the calendar too. */
export async function markCalendarEventLapsed(
  tx: Tx,
  id: number,
  { cleared }: { cleared: boolean },
  now: Date
): Promise<void> {
  await tx
    .updateTable("calendar_events")
    .set({
      state: "lapsed",
      next_attempt_at: null,
      ...(cleared ? { synced_hash: null, synced_starts_at: null } : {}),
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
}

/**
 * Pushes every future event again, e.g. after a reconnect that may be to
 * another Google account. Where the calendar already has them, nothing
 * changes. `synced_starts_at` is kept, so an event that has started is still
 * never moved.
 */
export async function resetCalendarEvents(
  tx: Tx,
  userId: number,
  now: Date
): Promise<void> {
  await tx
    .updateTable("calendar_events")
    .set({
      synced_hash: null,
      state: "pending",
      attempts: 0,
      next_attempt_at: now,
      last_error: null,
      updated_at: now,
    })
    .where("user_id", "=", userId)
    .where("body_hash", "is not", null)
    .where("starts_at", ">", now)
    .execute();
}

export type CalendarSyncCounts = {
  synced: number;
  waiting: number;
  /** Waiting events whose last attempt failed at least `failedAttempts` times. */
  failing: number;
};

/** Counts the events wanted from now on, by sync status. */
export async function calendarSyncCounts(
  tx: Tx,
  userId: number,
  now: Date,
  failedAttempts: number
): Promise<CalendarSyncCounts> {
  const row = await tx
    .selectFrom("calendar_events")
    .where("user_id", "=", userId)
    .where((eb) =>
      eb.or([eb("starts_at", ">", now), eb("synced_starts_at", ">", now)])
    )
    .select((eb) => [
      eb.fn
        .count<number>("id")
        .filterWhere(
          eb.and([eb("state", "=", "synced"), eb("body_hash", "is not", null)])
        )
        .as("synced"),
      eb.fn
        .count<number>("id")
        .filterWhere("state", "in", ["pending", "retrying"])
        .as("waiting"),
      eb.fn
        .count<number>("id")
        .filterWhere(
          eb.and([
            eb("state", "=", "retrying"),
            eb("attempts", ">=", failedAttempts),
          ])
        )
        .as("failing"),
    ])
    .executeTakeFirstOrThrow();
  return {
    synced: Number(row.synced),
    waiting: Number(row.waiting),
    failing: Number(row.failing),
  };
}

function toEventRow(row: {
  id: number;
  block_id: string;
  event_id: string;
  body: Record<string, unknown> | null;
  body_hash: string | null;
  starts_at: Date | null;
  synced_hash: string | null;
  synced_starts_at: Date | null;
  state: CalendarSyncState;
  attempts: number;
}): CalendarEventRow {
  return {
    id: row.id,
    blockId: row.block_id,
    eventId: row.event_id,
    body: row.body,
    bodyHash: row.body_hash,
    startsAt: row.starts_at,
    syncedHash: row.synced_hash,
    syncedStartsAt: row.synced_starts_at,
    state: row.state,
    attempts: row.attempts,
  };
}
