import type { Tx } from "../../store/index.js";
import {
  calendarSyncCounts,
  getGoogleConnection,
} from "../../store/calendar.js";
import { startCalendarConnect } from "./connect.js";
import { NOTICE_AFTER_ATTEMPTS } from "./publish.js";
import type { CalendarSetup } from "./types.js";

/** `/calendar`: the sync status, and a one-time link to connect or reconnect. */
export async function calendarCommand(
  tx: Tx,
  userId: number,
  setup: CalendarSetup,
  now: Date
): Promise<string> {
  if (!setup.ready) {
    return `Google Calendar isn't set up yet: ${setup.missing.join(", ")} ${
      setup.missing.length === 1 ? "isn't" : "aren't"
    } set in Railway.`;
  }
  const link = await startCalendarConnect(tx, userId, setup.google, now);
  const conn = await getGoogleConnection(tx, userId);
  if (!conn) {
    return `Open this link to connect Google Calendar. It works once, for 15 minutes:\n${link}`;
  }
  if (conn.status === "needs_reconnect") {
    return `I've lost access to Google Calendar. Open this link to reconnect. It works once, for 15 minutes:\n${link}`;
  }
  const counts = await calendarSyncCounts(
    tx,
    userId,
    now,
    NOTICE_AFTER_ATTEMPTS
  );
  const status =
    counts.waiting === 0
      ? `Google Calendar is connected and up to date: ${counts.synced} upcoming ${
          counts.synced === 1 ? "event" : "events"
        }.`
      : `Google Calendar is connected. ${counts.synced} upcoming ${
          counts.synced === 1 ? "event is" : "events are"
        } up to date and ${counts.waiting} ${
          counts.waiting === 1 ? "change is" : "changes are"
        } waiting to sync.`;
  return `${status}\n\nTo connect a different Google account, open this link. It works once, for 15 minutes:\n${link}`;
}
