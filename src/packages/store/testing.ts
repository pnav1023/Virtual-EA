import { sql } from "kysely";
import type { Actor, Db, MessageDirection } from "./index.js";

/** Empties every table. For tests only; never call against a real database. */
export async function resetForTests(db: Db): Promise<void> {
  await sql`truncate users, telegram_updates, messages, audit_events, job_runs, config_items, config_item_versions, plans, plan_revisions, whoop_connections, whoop_oauth_states, metric_observations, strain_days restart identity cascade`.execute(
    db
  );
}

export type StoredMessage = {
  direction: MessageDirection;
  text: string | null;
  telegramUpdateId: number | null;
};

export async function listMessages(
  db: Db,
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
  db: Db,
  telegramUserId: number
): Promise<StoredAuditEvent[]> {
  return db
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
}
