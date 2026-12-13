import { sql } from "kysely";
import type {
  ObservationSource,
  StrainTargetSource,
  WhoopConnectionStatus,
} from "./lib/schema.js";
import type { Tx } from "./index.js";

export type {
  ObservationSource,
  StrainTargetSource,
  WhoopConnectionStatus,
} from "./lib/schema.js";

export type WhoopConnection = {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  scope: string;
  status: WhoopConnectionStatus;
};

export type WhoopTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  scope: string;
};

export async function createWhoopOauthState(
  tx: Tx,
  s: { state: string; userId: number; expiresAt: Date }
): Promise<void> {
  await tx
    .insertInto("whoop_oauth_states")
    .values({ state: s.state, user_id: s.userId, expires_at: s.expiresAt })
    .execute();
}

/** Marks an unexpired, unused state as used and returns its user; else null. */
export async function consumeWhoopOauthState(
  tx: Tx,
  state: string,
  now: Date
): Promise<number | null> {
  const row = await tx
    .updateTable("whoop_oauth_states")
    .set({ used_at: now })
    .where("state", "=", state)
    .where("used_at", "is", null)
    .where("expires_at", ">", now)
    .returning("user_id")
    .executeTakeFirst();
  return row?.user_id ?? null;
}

/** Stores the tokens from a new consent, replacing any earlier connection. */
export async function saveWhoopConnection(
  tx: Tx,
  userId: number,
  tokens: WhoopTokens,
  now: Date
): Promise<void> {
  const values = {
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    expires_at: tokens.expiresAt,
    scope: tokens.scope,
    status: "connected" as const,
    connected_at: now,
    updated_at: now,
  };
  await tx
    .insertInto("whoop_connections")
    .values({ user_id: userId, ...values })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(values))
    .execute();
}

/**
 * The connection, locked until the transaction ends. Whoever holds the lock is
 * the only one allowed to spend the refresh token.
 */
export async function lockWhoopConnection(
  tx: Tx,
  userId: number
): Promise<WhoopConnection | null> {
  const row = await tx
    .selectFrom("whoop_connections")
    .where("user_id", "=", userId)
    .selectAll()
    .forUpdate()
    .executeTakeFirst();
  return row ? toConnection(row) : null;
}

export async function getWhoopConnection(
  tx: Tx,
  userId: number
): Promise<WhoopConnection | null> {
  const row = await tx
    .selectFrom("whoop_connections")
    .where("user_id", "=", userId)
    .selectAll()
    .executeTakeFirst();
  return row ? toConnection(row) : null;
}

/** Replaces the token pair in one statement. */
export async function updateWhoopTokens(
  tx: Tx,
  userId: number,
  tokens: WhoopTokens,
  now: Date
): Promise<void> {
  await tx
    .updateTable("whoop_connections")
    .set({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expires_at: tokens.expiresAt,
      scope: tokens.scope,
      updated_at: now,
    })
    .where("user_id", "=", userId)
    .execute();
}

/** Sets the status; returns false if it already had it. */
export async function setWhoopStatus(
  tx: Tx,
  userId: number,
  status: WhoopConnectionStatus,
  now: Date
): Promise<boolean> {
  const row = await tx
    .updateTable("whoop_connections")
    .set({ status, updated_at: now })
    .where("user_id", "=", userId)
    .where("status", "<>", status)
    .returning("user_id")
    .executeTakeFirst();
  return row !== undefined;
}

/** Makes the next request refresh first, e.g. after WHOOP rejected the token. */
export async function expireWhoopAccessToken(
  tx: Tx,
  userId: number,
  now: Date
): Promise<void> {
  await tx
    .updateTable("whoop_connections")
    .set({ expires_at: now, updated_at: now })
    .where("user_id", "=", userId)
    .execute();
}

export type Observation = {
  metric: string;
  source: ObservationSource;
  externalId: string;
  localDate: string;
  value: number | null;
  unit: string;
  startedAt: Date | null;
  endedAt: Date | null;
  details: Record<string, unknown>;
};

/**
 * Stores a source record once, keyed by its ID, and updates it in place when
 * the source sends it again. Returns true when it was new.
 */
export async function upsertObservation(
  tx: Tx,
  userId: number,
  o: Observation,
  now: Date
): Promise<boolean> {
  const values = {
    local_date: o.localDate,
    value: o.value,
    unit: o.unit,
    started_at: o.startedAt,
    ended_at: o.endedAt,
    details: JSON.stringify(o.details),
    updated_at: now,
  };
  const row = await tx
    .insertInto("metric_observations")
    .values({
      user_id: userId,
      metric: o.metric,
      source: o.source,
      external_id: o.externalId,
      ...values,
    })
    .onConflict((oc) =>
      oc
        .columns(["user_id", "source", "metric", "external_id"])
        .doUpdateSet(values)
    )
    // xmax is 0 only on a row this statement inserted.
    .returning(sql<boolean>`xmax = 0`.as("inserted"))
    .executeTakeFirstOrThrow();
  return row.inserted;
}

export type StoredObservation = Observation & { updatedAt: Date };

export async function listObservations(
  tx: Tx,
  userId: number,
  q: {
    source: ObservationSource;
    metric: string;
    localDates?: string[];
    externalIds?: string[];
  }
): Promise<StoredObservation[]> {
  let query = tx
    .selectFrom("metric_observations")
    .where("user_id", "=", userId)
    .where("source", "=", q.source)
    .where("metric", "=", q.metric);
  if (q.localDates) {
    if (q.localDates.length === 0) return [];
    query = query.where("local_date", "in", q.localDates);
  }
  if (q.externalIds) {
    if (q.externalIds.length === 0) return [];
    query = query.where("external_id", "in", q.externalIds);
  }
  const rows = await query
    .orderBy("started_at")
    .orderBy("id")
    .selectAll()
    .execute();
  return rows.map((r) => ({
    metric: r.metric,
    source: r.source,
    externalId: r.external_id ?? "",
    localDate: r.local_date,
    value: r.value,
    unit: r.unit,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    details: r.details,
    updatedAt: r.updated_at,
  }));
}

/** The latest observation of a metric, by start time. */
export async function latestObservation(
  tx: Tx,
  userId: number,
  source: ObservationSource,
  metric: string
): Promise<StoredObservation | null> {
  const row = await tx
    .selectFrom("metric_observations")
    .where("user_id", "=", userId)
    .where("source", "=", source)
    .where("metric", "=", metric)
    .orderBy("started_at", "desc")
    .orderBy("id", "desc")
    .selectAll()
    .executeTakeFirst();
  if (!row) return null;
  return {
    metric: row.metric,
    source: row.source,
    externalId: row.external_id ?? "",
    localDate: row.local_date,
    value: row.value,
    unit: row.unit,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    details: row.details,
    updatedAt: row.updated_at,
  };
}

export type StrainDay = {
  localDate: string;
  cycleId: string;
  askedAt: Date | null;
  userTarget: number | null;
  userTargetAt: Date | null;
  evaluatedAt: Date | null;
  strain: number | null;
  target: number | null;
  targetSource: StrainTargetSource | null;
  met: boolean | null;
};

export async function getStrainDay(
  tx: Tx,
  userId: number,
  localDate: string
): Promise<StrainDay | null> {
  const row = await tx
    .selectFrom("strain_days")
    .where("user_id", "=", userId)
    .where("local_date", "=", localDate)
    .selectAll()
    .executeTakeFirst();
  return row ? toStrainDay(row) : null;
}

/** The latest evaluated day before `beforeDate`. */
export async function latestEvaluatedStrainDay(
  tx: Tx,
  userId: number,
  beforeDate: string
): Promise<StrainDay | null> {
  const row = await tx
    .selectFrom("strain_days")
    .where("user_id", "=", userId)
    .where("local_date", "<", beforeDate)
    .where("evaluated_at", "is not", null)
    .orderBy("local_date", "desc")
    .selectAll()
    .executeTakeFirst();
  return row ? toStrainDay(row) : null;
}

/** The newest day whose target question is still unanswered, asked after `since`. */
export async function pendingStrainQuestion(
  tx: Tx,
  userId: number,
  since: Date
): Promise<StrainDay | null> {
  const row = await tx
    .selectFrom("strain_days")
    .where("user_id", "=", userId)
    .where("asked_at", ">", since)
    .where("user_target", "is", null)
    .where("evaluated_at", "is", null)
    .orderBy("local_date", "desc")
    .selectAll()
    .executeTakeFirst();
  return row ? toStrainDay(row) : null;
}

/** Records that the target question was asked; false if it already was. */
export async function claimStrainQuestion(
  tx: Tx,
  userId: number,
  day: { localDate: string; cycleId: string },
  now: Date
): Promise<boolean> {
  const row = await tx
    .insertInto("strain_days")
    .values({
      user_id: userId,
      local_date: day.localDate,
      cycle_id: day.cycleId,
      asked_at: now,
    })
    .onConflict((oc) =>
      oc
        .columns(["user_id", "local_date"])
        .doUpdateSet({ asked_at: now })
        .where("strain_days.asked_at", "is", null)
    )
    .returning("local_date")
    .executeTakeFirst();
  return row !== undefined;
}

export async function setStrainTarget(
  tx: Tx,
  userId: number,
  day: { localDate: string; cycleId: string },
  target: number,
  now: Date
): Promise<void> {
  await tx
    .insertInto("strain_days")
    .values({
      user_id: userId,
      local_date: day.localDate,
      cycle_id: day.cycleId,
      user_target: target,
      user_target_at: now,
    })
    .onConflict((oc) =>
      oc
        .columns(["user_id", "local_date"])
        .doUpdateSet({ user_target: target, user_target_at: now })
    )
    .execute();
}

/** Records a finished day's result once; false if it was already evaluated. */
export async function recordStrainEvaluation(
  tx: Tx,
  userId: number,
  day: { localDate: string; cycleId: string },
  result: {
    strain: number;
    target: number | null;
    targetSource: StrainTargetSource | null;
    met: boolean | null;
  },
  now: Date
): Promise<boolean> {
  const values = {
    evaluated_at: now,
    strain: result.strain,
    target: result.target,
    target_source: result.targetSource,
    met: result.met,
  };
  const row = await tx
    .insertInto("strain_days")
    .values({
      user_id: userId,
      local_date: day.localDate,
      cycle_id: day.cycleId,
      ...values,
    })
    .onConflict((oc) =>
      oc
        .columns(["user_id", "local_date"])
        .doUpdateSet(values)
        .where("strain_days.evaluated_at", "is", null)
    )
    .returning("local_date")
    .executeTakeFirst();
  return row !== undefined;
}

function toConnection(row: {
  access_token: string;
  refresh_token: string;
  expires_at: Date;
  scope: string;
  status: WhoopConnectionStatus;
}): WhoopConnection {
  return {
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    expiresAt: row.expires_at,
    scope: row.scope,
    status: row.status,
  };
}

function toStrainDay(row: {
  local_date: string;
  cycle_id: string;
  asked_at: Date | null;
  user_target: number | null;
  user_target_at: Date | null;
  evaluated_at: Date | null;
  strain: number | null;
  target: number | null;
  target_source: StrainTargetSource | null;
  met: boolean | null;
}): StrainDay {
  return {
    localDate: row.local_date,
    cycleId: row.cycle_id,
    askedAt: row.asked_at,
    userTarget: row.user_target,
    userTargetAt: row.user_target_at,
    evaluatedAt: row.evaluated_at,
    strain: row.strain,
    target: row.target,
    targetSource: row.target_source,
    met: row.met,
  };
}
