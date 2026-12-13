import { createGoogleApi } from "./lib/google-api.js";
import type { GoogleApp, GoogleCalendarClient } from "./lib/types.js";

export {
  completeCalendarConnect,
  type CalendarConnectOutcome,
} from "./lib/connect.js";
export {
  eventIdFor,
  runCalendarSync,
  type CalendarSyncOutcome,
} from "./lib/publish.js";
export { calendarCommand } from "./lib/replies.js";
export {
  CalendarApiError,
  CalendarNotFoundError,
  GoogleAuthError,
  type CalendarDeps,
  type CalendarEvent,
  type CalendarSetup,
  type GoogleApp,
  type GoogleCalendarClient,
} from "./lib/types.js";
export { CALENDAR_SCOPE, FREEBUSY_SCOPE } from "./lib/google-api.js";

export function createGoogleCalendarClient(
  app: GoogleApp,
  fetchImpl: typeof fetch = fetch
): GoogleCalendarClient {
  return createGoogleApi(app, fetchImpl);
}
