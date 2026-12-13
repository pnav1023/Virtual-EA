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

export type WhoopConnectionStatus = "connected" | "needs_reconnect";

export interface WhoopConnectionsTable {
  user_id: number;
  access_token: string;
  refresh_token: string;
  expires_at: Date;
  scope: string;
  status: WhoopConnectionStatus;
  connected_at: Date;
  updated_at: Date;
}

export interface WhoopOauthStatesTable {
  state: string;
  user_id: number;
  expires_at: Date;
  used_at: Date | null;
  created_at: CreatedAt;
}

export type ObservationSource = "manual" | "whoop";

export interface MetricObservationsTable {
  id: Generated<number>;
  user_id: number;
  metric: string;
  source: ObservationSource;
  /** The source's own record ID; with source and metric it identifies the record. */
  external_id: string | null;
  /** YYYY-MM-DD; read back as a string, never as a Date. */
  local_date: string;
  value: number | null;
  unit: string;
  started_at: Date | null;
  ended_at: Date | null;
  details: JSONColumnType<Record<string, unknown>>;
  created_at: CreatedAt;
  updated_at: Date;
}

export type StrainTargetSource = "whoop_app" | "estimated";

export interface StrainDaysTable {
  user_id: number;
  /** The WHOOP cycle's day, YYYY-MM-DD. */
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
}

export interface Database {
  users: UsersTable;
  whoop_connections: WhoopConnectionsTable;
  whoop_oauth_states: WhoopOauthStatesTable;
  metric_observations: MetricObservationsTable;
  strain_days: StrainDaysTable;
  telegram_updates: TelegramUpdatesTable;
  messages: MessagesTable;
  audit_events: AuditEventsTable;
  job_runs: JobRunsTable;
  config_items: ConfigItemsTable;
  config_item_versions: ConfigItemVersionsTable;
  plans: PlansTable;
  plan_revisions: PlanRevisionsTable;
}
