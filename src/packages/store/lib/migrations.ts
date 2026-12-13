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
};
