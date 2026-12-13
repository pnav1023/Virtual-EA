import { sql } from "kysely";
import type { Db } from "./index.js";

/** Empties every table. For tests only; never call against a real database. */
export async function resetForTests(db: Db): Promise<void> {
  await sql`truncate users, telegram_updates, messages, audit_events, job_runs restart identity cascade`.execute(
    db
  );
}
