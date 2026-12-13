import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import { Migrator } from "kysely/migration";
import pg from "pg";
import { migrations } from "./lib/migrations.js";
import type { Actor, Database, MessageDirection } from "./lib/schema.js";

export type { Actor, MessageDirection } from "./lib/schema.js";

export type Db = Kysely<Database>;
/** A database handle that may be the root connection or an open transaction. */
export type Tx = Kysely<Database> | Transaction<Database>;

// Postgres returns bigint (int8) as a string. Every bigint here is a row id or a
// Telegram ID, and Telegram IDs fit in 52 bits, so numbers are safe.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export function createDb(connectionString: string): Db {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString, max: 5 }),
    }),
  });
}

export async function migrateToLatest(db: Db): Promise<string[]> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: async () => migrations },
  });
  const { error, results } = await migrator.migrateToLatest();
  if (error) throw error;
  return (results ?? [])
    .filter((r) => r.status === "Success")
    .map((r) => r.migrationName);
}

export async function isHealthy(db: Db): Promise<boolean> {
  try {
    await sql`select 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}

export function inTransaction<T>(
  db: Db,
  fn: (tx: Transaction<Database>) => Promise<T>
): Promise<T> {
  return db.transaction().execute(fn);
}

/** Returns the internal user id for a Telegram user, creating the user once. */
export async function ensureUser(
  tx: Tx,
  telegramUserId: number
): Promise<number> {
  const row = await tx
    .insertInto("users")
    .values({ telegram_user_id: telegramUserId })
    .onConflict((oc) =>
      oc
        .column("telegram_user_id")
        .doUpdateSet({ telegram_user_id: telegramUserId })
    )
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * Records a Telegram update as received. Returns false if it was already
 * claimed, so a redelivered update is processed once. Inside a transaction, a
 * concurrent duplicate waits for the first one to commit or roll back.
 */
export async function claimTelegramUpdate(
  tx: Tx,
  updateId: number,
  userId: number
): Promise<boolean> {
  const row = await tx
    .insertInto("telegram_updates")
    .values({ update_id: updateId, user_id: userId })
    .onConflict((oc) => oc.column("update_id").doNothing())
    .returning("update_id")
    .executeTakeFirst();
  return row !== undefined;
}

/** Claims a job run by key. Returns false if this run already happened. */
export async function claimJobRun(
  tx: Tx,
  userId: number,
  job: string,
  runKey: string
): Promise<boolean> {
  const row = await tx
    .insertInto("job_runs")
    .values({ user_id: userId, job, run_key: runKey })
    .onConflict((oc) => oc.columns(["user_id", "job", "run_key"]).doNothing())
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

export async function saveMessage(
  tx: Tx,
  message: {
    userId: number;
    direction: MessageDirection;
    chatId: number;
    text: string | null;
    telegramUpdateId?: number;
  }
): Promise<void> {
  await tx
    .insertInto("messages")
    .values({
      user_id: message.userId,
      direction: message.direction,
      chat_id: message.chatId,
      text: message.text,
      telegram_update_id: message.telegramUpdateId ?? null,
    })
    .execute();
}

export async function appendAudit(
  tx: Tx,
  event: {
    userId: number;
    actor: Actor;
    action: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  await tx
    .insertInto("audit_events")
    .values({
      user_id: event.userId,
      actor: event.actor,
      action: event.action,
      details: JSON.stringify(event.details ?? {}),
    })
    .execute();
}

export type StoredMessage = {
  direction: MessageDirection;
  text: string | null;
  telegramUpdateId: number | null;
};

export async function listMessages(
  db: Tx,
  telegramUserId: number
): Promise<StoredMessage[]> {
  const rows = await db
    .selectFrom("messages")
    .innerJoin("users", "users.id", "messages.user_id")
    .where("users.telegram_user_id", "=", telegramUserId)
    .orderBy("messages.id")
    .select([
      "messages.direction",
      "messages.text",
      "messages.telegram_update_id",
    ])
    .execute();
  return rows.map((r) => ({
    direction: r.direction,
    text: r.text,
    telegramUpdateId: r.telegram_update_id,
  }));
}

export type StoredAuditEvent = {
  actor: Actor;
  action: string;
  details: Record<string, unknown>;
};

export async function listAuditEvents(
  db: Tx,
  telegramUserId: number
): Promise<StoredAuditEvent[]> {
  const rows = await db
    .selectFrom("audit_events")
    .innerJoin("users", "users.id", "audit_events.user_id")
    .where("users.telegram_user_id", "=", telegramUserId)
    .orderBy("audit_events.id")
    .select([
      "audit_events.actor",
      "audit_events.action",
      "audit_events.details",
    ])
    .execute();
  return rows;
}
