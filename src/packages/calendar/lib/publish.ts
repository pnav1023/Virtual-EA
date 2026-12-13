import { createHash } from "node:crypto";
import { loadGoalConfig, type CurrentGoalConfig } from "../../goals/index.js";
import type { PlanBlock } from "../../planning/index.js";
import { upcomingBlocks } from "../../plans/index.js";
import {
  appendAudit,
  ensureUser,
  inTransaction,
  recordOutboundMessage,
  type Tx,
} from "../../store/index.js";
import {
  calendarEventsToStage,
  calendarSyncCounts,
  dueCalendarEvents,
  getGoogleConnection,
  lockDueCalendarEvent,
  markCalendarEventFailed,
  markCalendarEventLapsed,
  markCalendarEventSynced,
  resetCalendarEvents,
  stageCalendarEvent,
  updateGoogleConnection,
  type CalendarEventRow,
} from "../../store/calendar.js";
import { calendarAccess, expireAccessToken } from "./tokens.js";
import {
  CalendarApiError,
  CalendarNotFoundError,
  GoogleAuthError,
  type CalendarDeps,
  type CalendarEvent,
  type GoogleCalendarClient,
} from "./types.js";

/** Failed attempts on one event before he hears that the sync is incomplete. */
export const NOTICE_AFTER_ATTEMPTS = 2;
const RETRY_BASE_MS = 10 * 60_000;
const RETRY_MAX_MS = 6 * 60 * 60_000;

export type CalendarSyncOutcome =
  "not_connected" | "needs_reconnect" | "no_settings" | "synced" | "incomplete";

const LOST_TEXT = [
  "I've lost access to Google Calendar, so it may not show your latest plan. The plan itself is safe here.",
  "Send /calendar to reconnect.",
].join("\n\n");

const incompleteText = (waiting: number) =>
  [
    `Calendar sync is incomplete: ${waiting} ${waiting === 1 ? "change hasn't" : "changes haven't"} reached Google Calendar yet. Your plan is safe here, and I'll keep retrying.`,
    "Until then, /week shows the current plan.",
  ].join("\n\n");

/**
 * Publishes the latest week plans to the managed calendar. First the wanted
 * state of every future event is written to the database (staging), then
 * each event that differs from what Google last accepted is pushed. Event
 * ids come from block ids, so pushing twice never duplicates an event.
 * Nothing that has started is changed. A failed event is retried with
 * backoff on later runs, and he is told once per outage.
 */
export async function runCalendarSync(
  deps: CalendarDeps,
  now: Date
): Promise<CalendarSyncOutcome> {
  const userId = await inTransaction(deps.db, (tx) =>
    ensureUser(tx, deps.telegramUserId)
  );
  const staged = await inTransaction(deps.db, async (tx) => {
    const conn = await getGoogleConnection(tx, userId);
    if (!conn) return "not_connected" as const;
    if (conn.status === "needs_reconnect") return "needs_reconnect" as const;
    const config = await loadGoalConfig(tx, userId);
    if (!config) return "no_settings" as const;
    await stagePlan(tx, userId, config, now);
    return { timeZone: config.settings.timezone };
  });
  if (typeof staged === "string") return staged;

  const pushed = await pushDue(deps, userId, staged.timeZone, now);
  if (pushed === "needs_reconnect") return "needs_reconnect";

  return inTransaction(deps.db, async (tx) => {
    if (pushed.total > 0) {
      await appendAudit(tx, {
        userId,
        actor: "system",
        action: "calendar_synced",
        details: pushed.counts,
      });
    }
    const counts = await calendarSyncCounts(
      tx,
      userId,
      now,
      NOTICE_AFTER_ATTEMPTS
    );
    const conn = await getGoogleConnection(tx, userId);
    if (counts.failing > 0 && conn && !conn.syncNoticeSent) {
      await notify(
        deps,
        tx,
        userId,
        incompleteText(counts.waiting),
        "calendar_sync_incomplete"
      );
      await updateGoogleConnection(tx, userId, { syncNoticeSent: true }, now);
    } else if (counts.waiting === 0 && conn?.syncNoticeSent) {
      await updateGoogleConnection(tx, userId, { syncNoticeSent: false }, now);
    }
    return counts.waiting === 0 ? "synced" : "incomplete";
  });
}

async function stagePlan(
  tx: Tx,
  userId: number,
  config: CurrentGoalConfig,
  now: Date
): Promise<void> {
  const timeZone = config.settings.timezone;
  const blocks = await upcomingBlocks(tx, userId, now, timeZone);
  const instructions = new Map(
    config.templates.map((t) => [t.key, t.instructions])
  );
  const wanted = new Map(
    blocks.map((b) => [b.id, toEvent(b, instructions, timeZone)])
  );
  const rows = await calendarEventsToStage(tx, userId, [...wanted.keys()], now);
  const byBlock = new Map(rows.map((r) => [r.blockId, r]));

  for (const [blockId, event] of wanted) {
    const body = serialize(event);
    const hash = hashOf(body);
    const row = byBlock.get(blockId);
    // Unchanged: keep its status, including any retry backoff.
    if (row?.bodyHash === hash) continue;
    await stageCalendarEvent(
      tx,
      userId,
      {
        blockId,
        eventId: eventIdFor(blockId),
        body,
        bodyHash: hash,
        startsAt: event.start,
        state: row?.syncedHash === hash ? "synced" : "pending",
      },
      now
    );
  }
  // Future events no plan wants any more are removed.
  for (const row of rows) {
    if (wanted.has(row.blockId) || row.bodyHash === null) continue;
    if (!row.startsAt || row.startsAt.getTime() <= now.getTime()) continue;
    await stageCalendarEvent(
      tx,
      userId,
      {
        blockId: row.blockId,
        eventId: row.eventId,
        body: null,
        bodyHash: null,
        startsAt: null,
        state: row.syncedStartsAt === null ? "synced" : "pending",
      },
      now
    );
  }
}

type PushCounts = {
  upserted: number;
  deleted: number;
  failed: number;
  lapsed: number;
  /** Held by a concurrent sync. */
  skipped: number;
};

type Access = { token: string; calendarId: string };

async function pushDue(
  deps: CalendarDeps,
  userId: number,
  timeZone: string,
  now: Date
): Promise<{ total: number; counts: PushCounts } | "needs_reconnect"> {
  const counts: PushCounts = {
    upserted: 0,
    deleted: 0,
    failed: 0,
    lapsed: 0,
    skipped: 0,
  };
  const total = () =>
    counts.upserted + counts.deleted + counts.failed + counts.lapsed;

  // A replaced calendar is retried once, against the new calendar.
  for (let round = 0; round < 2; round++) {
    const ids = await inTransaction(deps.db, (tx) =>
      dueCalendarEvents(tx, userId, now)
    );
    if (ids.length === 0) break;

    let access;
    try {
      access = await calendarAccess(deps, userId, timeZone, now);
    } catch (error) {
      if (!(error instanceof CalendarApiError)) throw error;
      // Google is unreachable: every due event counts one failed attempt.
      for (const id of ids) counts[await failDue(deps, id, error, now)]++;
      break;
    }
    if (access.kind === "not_connected") break;
    if (access.kind === "needs_reconnect") {
      if (access.justLost) {
        await inTransaction(deps.db, (tx) =>
          notify(deps, tx, userId, LOST_TEXT, "google_calendar_lost")
        );
      }
      return "needs_reconnect";
    }

    try {
      for (const id of ids) counts[await pushOne(deps, access, id, now)]++;
      break;
    } catch (error) {
      if (error instanceof GoogleAuthError) {
        // The access token was refused: the next run refreshes it, and a
        // revoked consent then shows up as a lost connection.
        await expireAccessToken(deps.db, userId, now);
        break;
      }
      if (!(error instanceof CalendarNotFoundError)) throw error;
      await inTransaction(deps.db, async (tx) => {
        await updateGoogleConnection(tx, userId, { calendarId: null }, now);
        await resetCalendarEvents(tx, userId, now);
        await appendAudit(tx, {
          userId,
          actor: "system",
          action: "managed_calendar_missing",
          details: {},
        });
      });
    }
  }
  return { total: total(), counts };
}

/**
 * Pushes one due event under its row lock. Auth and missing-calendar errors
 * abort the whole pass; a failed call schedules a retry.
 */
async function pushOne(
  deps: CalendarDeps,
  access: Access,
  id: number,
  now: Date
): Promise<keyof PushCounts> {
  return inTransaction(deps.db, async (tx) => {
    const row = await lockDueCalendarEvent(tx, id, now);
    if (!row) return "skipped";
    let change;
    try {
      change = await applyChange(deps.google, access, row, now);
    } catch (error) {
      if (!(error instanceof CalendarApiError)) throw error;
      await recordFailure(tx, row, error, now);
      return "failed";
    }
    if (change.result === "lapsed") {
      await markCalendarEventLapsed(tx, id, { cleared: change.cleared }, now);
    } else {
      await markCalendarEventSynced(tx, id, change.synced, now);
    }
    return change.result;
  });
}

type Change =
  | {
      result: "upserted" | "deleted";
      synced: { eventId: string; hash: string | null; startsAt: Date | null };
    }
  | { result: "lapsed"; cleared: boolean };

/**
 * Makes Google match one row without touching anything that has started: a
 * started event stays as it is, and a block whose start passed before Google
 * accepted it is not added in the past.
 */
async function applyChange(
  google: GoogleCalendarClient,
  { token, calendarId }: Access,
  row: CalendarEventRow,
  now: Date
): Promise<Change> {
  const started = (d: Date | null) =>
    d !== null && d.getTime() <= now.getTime();
  const onCalendar = row.syncedStartsAt !== null;

  if (!row.body) {
    if (started(row.syncedStartsAt))
      return { result: "lapsed", cleared: false };
    await google.deleteEvent(token, calendarId, row.eventId);
    return {
      result: "deleted",
      synced: { eventId: row.eventId, hash: null, startsAt: null },
    };
  }

  const event = parse(row.body);
  if (started(event.start)) {
    // Too late to add; an older copy still ahead would mislead, so it goes.
    if (onCalendar && !started(row.syncedStartsAt)) {
      await google.deleteEvent(token, calendarId, row.eventId);
      return { result: "lapsed", cleared: true };
    }
    return { result: "lapsed", cleared: false };
  }
  // The copy on the calendar has started, so it stays as it was and the
  // block's new time gets an event of its own.
  const eventId = started(row.syncedStartsAt)
    ? eventIdFor(`${row.blockId}|${event.start.toISOString()}`)
    : row.eventId;
  await google.putEvent(token, calendarId, eventId, event);
  return {
    result: "upserted",
    synced: { eventId, hash: row.bodyHash, startsAt: event.start },
  };
}

/** Counts one failed attempt for a due event that Google couldn't be reached for. */
async function failDue(
  deps: CalendarDeps,
  id: number,
  error: CalendarApiError,
  now: Date
): Promise<keyof PushCounts> {
  return inTransaction(deps.db, async (tx) => {
    const row = await lockDueCalendarEvent(tx, id, now);
    if (!row) return "skipped";
    await recordFailure(tx, row, error, now);
    return "failed";
  });
}

async function recordFailure(
  tx: Tx,
  row: CalendarEventRow,
  error: CalendarApiError,
  now: Date
): Promise<void> {
  const attempts = row.attempts + 1;
  const delay = Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
  await markCalendarEventFailed(
    tx,
    row.id,
    {
      attempts,
      nextAttemptAt: new Date(now.getTime() + delay),
      error: error.message.slice(0, 200),
    },
    now
  );
}

async function notify(
  deps: CalendarDeps,
  tx: Tx,
  userId: number,
  text: string,
  kind: string
): Promise<void> {
  await deps.telegram.sendMessage(deps.telegramUserId, text);
  await recordOutboundMessage(tx, {
    userId,
    chatId: deps.telegramUserId,
    text,
    actor: "assistant",
    kind,
  });
}

function toEvent(
  block: PlanBlock,
  instructions: Map<string, string | null>,
  timeZone: string
): CalendarEvent {
  return {
    summary: block.label,
    description:
      block.kind === "activity" ? (instructions.get(block.key) ?? null) : null,
    start: block.start,
    end: block.end,
    timeZone,
  };
}

/** A calendar event as stored in `calendar_events.body`. */
type StoredEventBody = {
  summary: string;
  description: string | null;
  start: string;
  end: string;
  timeZone: string;
};

function serialize(e: CalendarEvent): StoredEventBody {
  return {
    summary: e.summary,
    description: e.description,
    start: e.start.toISOString(),
    end: e.end.toISOString(),
    timeZone: e.timeZone,
  };
}

function parse(stored: Record<string, unknown>): CalendarEvent {
  // Only `serialize` writes this column.
  const body = stored as StoredEventBody;
  return { ...body, start: new Date(body.start), end: new Date(body.end) };
}

function hashOf(body: StoredEventBody): string {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

const BASE32HEX = "0123456789abcdefghijklmnopqrstuv";

/**
 * The Google event id for a block: its id in base32hex, the only alphabet
 * Google accepts. It is reversible, so an event always names its block.
 */
export function eventIdFor(blockId: string): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of Buffer.from(blockId, "utf8")) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32HEX[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32HEX[(value << (5 - bits)) & 31];
  return out;
}
