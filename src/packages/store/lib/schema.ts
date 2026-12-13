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

export type Actor =
  "user_via_telegram" | "user_via_seed" | "assistant" | "system";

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

export type ConfigKind = "settings" | "goal" | "template";

export interface ConfigItemsTable {
  id: Generated<number>;
  user_id: number;
  kind: ConfigKind;
  key: string;
  created_at: CreatedAt;
}

export interface ConfigItemVersionsTable {
  id: Generated<number>;
  item_id: number;
  version: number;
  body: JSONColumnType<Record<string, unknown>>;
  archived: boolean;
  actor: Actor;
  created_at: CreatedAt;
}

export type PlanKind = "day" | "week";

export interface PlansTable {
  id: Generated<number>;
  user_id: number;
  kind: PlanKind;
  /** YYYY-MM-DD; read back as a string, never as a Date. */
  start_date: ColumnType<string, string, never>;
  created_at: CreatedAt;
}

export interface PlanRevisionsTable {
  id: Generated<number>;
  plan_id: number;
  number: number;
  parent_id: number | null;
  trigger: string;
  actor: Actor;
  blocks: JSONColumnType<unknown[]>;
  shortfalls: JSONColumnType<unknown[]>;
  inputs: JSONColumnType<Record<string, unknown>>;
  created_at: CreatedAt;
}

export type GoogleConnectionStatus = "connected" | "needs_reconnect";

export interface GoogleConnectionsTable {
  user_id: number;
  access_token: string;
  refresh_token: string;
  expires_at: Date;
  scope: string;
  status: GoogleConnectionStatus;
  calendar_id: string | null;
  sync_notice_sent: Generated<boolean>;
  connected_at: Date;
  updated_at: Date;
}

export interface GoogleOauthStatesTable {
  state: string;
  user_id: number;
  expires_at: Date;
}

export type CalendarSyncState = "pending" | "synced" | "retrying" | "lapsed";

export interface CalendarEventsTable {
  id: Generated<number>;
  user_id: number;
  block_id: string;
  event_id: string;
  body: JSONColumnType<Record<string, unknown> | null>;
  body_hash: string | null;
  starts_at: Date | null;
  synced_hash: string | null;
  synced_starts_at: Date | null;
  state: CalendarSyncState;
  attempts: Generated<number>;
  next_attempt_at: Date | null;
  last_error: string | null;
  updated_at: Date;
}

export interface Database {
  users: UsersTable;
  telegram_updates: TelegramUpdatesTable;
  messages: MessagesTable;
  audit_events: AuditEventsTable;
  job_runs: JobRunsTable;
  config_items: ConfigItemsTable;
  config_item_versions: ConfigItemVersionsTable;
  plans: PlansTable;
  plan_revisions: PlanRevisionsTable;
  google_connections: GoogleConnectionsTable;
  google_oauth_states: GoogleOauthStatesTable;
  calendar_events: CalendarEventsTable;
}
