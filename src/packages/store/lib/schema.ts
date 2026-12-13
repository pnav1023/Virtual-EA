import type { ColumnType, Generated, JSONColumnType } from "kysely";

type CreatedAt = ColumnType<Date, never, never>;

export interface UsersTable {
  id: Generated<number>;
  telegram_user_id: number;
  created_at: CreatedAt;
}

export interface TelegramUpdatesTable {
  update_id: number;
  user_id: number;
  received_at: CreatedAt;
}

export type MessageDirection = "inbound" | "outbound";

export interface MessagesTable {
  id: Generated<number>;
  user_id: number;
  direction: MessageDirection;
  chat_id: number;
  text: string | null;
  telegram_update_id: number | null;
  created_at: CreatedAt;
}

export type Actor = "user_via_telegram" | "assistant" | "system";

export interface AuditEventsTable {
  id: Generated<number>;
  user_id: number;
  actor: Actor;
  action: string;
  details: JSONColumnType<Record<string, unknown>>;
  created_at: CreatedAt;
}

export interface JobRunsTable {
  id: Generated<number>;
  user_id: number;
  job: string;
  run_key: string;
  created_at: CreatedAt;
}

export interface Database {
  users: UsersTable;
  telegram_updates: TelegramUpdatesTable;
  messages: MessagesTable;
  audit_events: AuditEventsTable;
  job_runs: JobRunsTable;
}
