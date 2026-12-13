import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";

// Migrations are registered here in order and never edited once deployed.
export const migrations: Record<string, Migration> = {
  "0001_walking_skeleton": {
    async up(db: Kysely<unknown>) {
      await db.schema
        .createTable("users")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("telegram_user_id", "bigint", (c) => c.notNull().unique())
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .execute();

      await db.schema
        .createTable("telegram_updates")
        .addColumn("update_id", "bigint", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("received_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .execute();

      await db.schema
        .createTable("messages")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("direction", "text", (c) =>
          c.notNull().check(sql`direction in ('inbound', 'outbound')`)
        )
        .addColumn("chat_id", "bigint", (c) => c.notNull())
        .addColumn("text", "text")
        .addColumn("telegram_update_id", "bigint", (c) =>
          c.references("telegram_updates.update_id")
        )
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .execute();

      await db.schema
        .createTable("audit_events")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("actor", "text", (c) => c.notNull())
        .addColumn("action", "text", (c) => c.notNull())
        .addColumn("details", "jsonb", (c) =>
          c.notNull().defaultTo(sql`'{}'::jsonb`)
        )
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .execute();

      await db.schema
        .createTable("job_runs")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("job", "text", (c) => c.notNull())
        .addColumn("run_key", "text", (c) => c.notNull())
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .addUniqueConstraint("job_runs_user_job_run_key", [
          "user_id",
          "job",
          "run_key",
        ])
        .execute();
    },
    async down(db: Kysely<unknown>) {
      for (const table of [
        "job_runs",
        "audit_events",
        "messages",
        "telegram_updates",
        "users",
      ]) {
        await db.schema.dropTable(table).execute();
      }
    },
  },

  "0002_goals_and_settings": {
    async up(db: Kysely<unknown>) {
      // One row per setting group, goal or activity template; its key never
      // changes. Each change appends a version, so history is never rewritten.
      await db.schema
        .createTable("config_items")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("kind", "text", (c) =>
          c.notNull().check(sql`kind in ('settings', 'goal', 'template')`)
        )
        .addColumn("key", "text", (c) => c.notNull())
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .addUniqueConstraint("config_items_user_kind_key", [
          "user_id",
          "kind",
          "key",
        ])
        .execute();

      await db.schema
        .createTable("config_item_versions")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("item_id", "bigint", (c) =>
          c.notNull().references("config_items.id")
        )
        .addColumn("version", "integer", (c) => c.notNull())
        .addColumn("body", "jsonb", (c) => c.notNull())
        .addColumn("archived", "boolean", (c) => c.notNull().defaultTo(false))
        .addColumn("actor", "text", (c) => c.notNull())
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .addUniqueConstraint("config_item_versions_item_version", [
          "item_id",
          "version",
        ])
        .execute();
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("config_item_versions").execute();
      await db.schema.dropTable("config_items").execute();
    },
  },

  "0003_plan_revisions": {
    async up(db: Kysely<unknown>) {
      // One row per planned period. Every change to its plan appends a
      // revision; revisions are never updated or deleted.
      await db.schema
        .createTable("plans")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("kind", "text", (c) =>
          c.notNull().check(sql`kind in ('day')`)
        )
        .addColumn("start_date", "date", (c) => c.notNull())
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .addUniqueConstraint("plans_user_kind_start_date", [
          "user_id",
          "kind",
          "start_date",
        ])
        .execute();

      await db.schema
        .createTable("plan_revisions")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("plan_id", "bigint", (c) =>
          c.notNull().references("plans.id")
        )
        .addColumn("number", "integer", (c) => c.notNull())
        .addColumn("parent_id", "bigint", (c) =>
          c.references("plan_revisions.id")
        )
        .addColumn("trigger", "text", (c) => c.notNull())
        .addColumn("actor", "text", (c) => c.notNull())
        .addColumn("blocks", "jsonb", (c) => c.notNull())
        .addColumn("shortfalls", "jsonb", (c) => c.notNull())
        .addColumn("inputs", "jsonb", (c) => c.notNull())
        .addColumn("created_at", "timestamptz", (c) =>
          c.notNull().defaultTo(sql`now()`)
        )
        .addUniqueConstraint("plan_revisions_plan_number", [
          "plan_id",
          "number",
        ])
        .execute();

      await sql`
        create function reject_revision_change() returns trigger
        language plpgsql as $$
        begin
          raise exception 'plan revisions are immutable';
        end;
        $$
      `.execute(db);
      await sql`
        create trigger plan_revisions_immutable
        before update or delete on plan_revisions
        for each row execute function reject_revision_change()
      `.execute(db);
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("plan_revisions").execute();
      await db.schema.dropTable("plans").execute();
      await sql`drop function reject_revision_change`.execute(db);
    },
  },
  "0004_week_plans": {
    async up(db: Kysely<unknown>) {
      await sql`alter table plans drop constraint plans_kind_check`.execute(db);
      await sql`
        alter table plans add constraint plans_kind_check
        check (kind in ('day', 'week'))
      `.execute(db);
    },
    async down(db: Kysely<unknown>) {
      await sql`alter table plans drop constraint plans_kind_check`.execute(db);
      await sql`
        alter table plans add constraint plans_kind_check check (kind in ('day'))
      `.execute(db);
    },
  },

  "0006_google_calendar": {
    async up(db: Kysely<unknown>) {
      // Tokens are sealed by the encryption package before they get here.
      await db.schema
        .createTable("google_connections")
        .addColumn("user_id", "bigint", (c) =>
          c.primaryKey().references("users.id")
        )
        .addColumn("access_token", "text", (c) => c.notNull())
        .addColumn("refresh_token", "text", (c) => c.notNull())
        .addColumn("expires_at", "timestamptz", (c) => c.notNull())
        .addColumn("scope", "text", (c) => c.notNull())
        .addColumn("status", "text", (c) =>
          c.notNull().check(sql`status in ('connected', 'needs_reconnect')`)
        )
        .addColumn("calendar_id", "text")
        .addColumn("sync_notice_sent", "boolean", (c) =>
          c.notNull().defaultTo(false)
        )
        .addColumn("connected_at", "timestamptz", (c) => c.notNull())
        .addColumn("updated_at", "timestamptz", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("google_oauth_states")
        .addColumn("state", "text", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("expires_at", "timestamptz", (c) => c.notNull())
        .execute();

      // One row per plan block ever published: what the managed calendar
      // should hold (body; null means the event should not exist), what it
      // last accepted (synced_hash) and the sync status.
      await db.schema
        .createTable("calendar_events")
        .addColumn("id", "bigserial", (c) => c.primaryKey())
        .addColumn("user_id", "bigint", (c) =>
          c.notNull().references("users.id")
        )
        .addColumn("block_id", "text", (c) => c.notNull())
        .addColumn("event_id", "text", (c) => c.notNull())
        .addColumn("body", "jsonb")
        .addColumn("body_hash", "text")
        .addColumn("starts_at", "timestamptz")
        .addColumn("synced_hash", "text")
        .addColumn("synced_starts_at", "timestamptz")
        .addColumn("state", "text", (c) =>
          c
            .notNull()
            .check(sql`state in ('pending', 'synced', 'retrying', 'lapsed')`)
        )
        .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("next_attempt_at", "timestamptz")
        .addColumn("last_error", "text")
        .addColumn("updated_at", "timestamptz", (c) => c.notNull())
        .addUniqueConstraint("calendar_events_user_block", [
          "user_id",
          "block_id",
        ])
        .execute();
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("calendar_events").execute();
      await db.schema.dropTable("google_oauth_states").execute();
      await db.schema.dropTable("google_connections").execute();
    },
  },
};
