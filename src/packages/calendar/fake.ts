import {
  CALENDAR_SCOPE,
  CalendarApiError,
  CalendarNotFoundError,
  FREEBUSY_SCOPE,
  GoogleAuthError,
  type CalendarEvent,
  type GoogleCalendarClient,
} from "./index.js";

export const FAKE_AUTHORIZE_URL = "https://accounts.google.test/auth";

type FakeCalendar = {
  summary: string;
  timeZone: string;
  events: Map<string, CalendarEvent & { status: "confirmed" | "cancelled" }>;
};

/**
 * An in-memory Google: one account, its app-created calendars and their
 * events. A code is accepted once; only the latest access token works.
 */
export function createFakeGoogleCalendar() {
  const calendars = new Map<string, FakeCalendar>();
  const codes = new Map<string, string>();
  let tokenNumber = 0;
  let validAccess: string | null = null;
  let validRefresh: string | null = null;
  let down = false;
  let calendarCount = 0;
  const calls = { refresh: 0, putEvent: 0, deleteEvent: 0, createCalendar: 0 };

  function issue(scope: string, withRefresh: boolean) {
    tokenNumber++;
    validAccess = `access-${tokenNumber}`;
    if (withRefresh) validRefresh = `refresh-${tokenNumber}`;
    return {
      accessToken: validAccess,
      refreshToken: withRefresh ? validRefresh : null,
      expiresInSeconds: 3600,
      scope,
    };
  }

  function check(accessToken: string) {
    if (down) throw new CalendarApiError(503, "fake Google is down");
    if (accessToken !== validAccess) throw new GoogleAuthError("401");
  }

  function calendar(id: string): FakeCalendar {
    const c = calendars.get(id);
    if (!c) throw new CalendarNotFoundError("the managed calendar is gone");
    return c;
  }

  const client: GoogleCalendarClient = {
    authorizeUrl(state) {
      return `${FAKE_AUTHORIZE_URL}?state=${encodeURIComponent(state)}`;
    },
    async exchangeCode(code) {
      if (down) throw new CalendarApiError(503, "fake Google is down");
      const scope = codes.get(code);
      codes.delete(code);
      if (scope === undefined) throw new GoogleAuthError("invalid_grant");
      return issue(scope, true);
    },
    async refresh(refreshToken) {
      calls.refresh++;
      if (down) throw new CalendarApiError(503, "fake Google is down");
      if (refreshToken !== validRefresh) {
        throw new GoogleAuthError("invalid_grant");
      }
      return issue(`${CALENDAR_SCOPE} ${FREEBUSY_SCOPE}`, false);
    },
    async createCalendar(accessToken, c) {
      calls.createCalendar++;
      check(accessToken);
      const id = `cal-${++calendarCount}@group.calendar.google.com`;
      calendars.set(id, {
        summary: c.summary,
        timeZone: c.timeZone,
        events: new Map(),
      });
      return id;
    },
    async putEvent(accessToken, calendarId, eventId, event) {
      calls.putEvent++;
      check(accessToken);
      if (!/^[0-9a-v]{5,1024}$/.test(eventId)) {
        throw new CalendarApiError(400, "invalid event id");
      }
      calendar(calendarId).events.set(eventId, {
        ...event,
        status: "confirmed",
      });
    },
    async deleteEvent(accessToken, calendarId, eventId) {
      calls.deleteEvent++;
      check(accessToken);
      const e = calendars.get(calendarId)?.events.get(eventId);
      if (e) e.status = "cancelled";
    },
  };

  return {
    ...client,
    calls,
    /** Makes `code` valid once, granting `scope` (default: everything asked). */
    allowCode(code: string, scope = `${CALENDAR_SCOPE} ${FREEBUSY_SCOPE}`) {
      codes.set(code, scope);
    },
    /** Every call fails as an outage until `restore()`. */
    goDown() {
      down = true;
    },
    restore() {
      down = false;
    },
    /** He removed the app's access in his Google account. */
    revokeAccess() {
      validAccess = null;
      validRefresh = null;
    },
    /** The access token stops working; the refresh token still does. */
    expireAccessToken() {
      validAccess = null;
    },
    deleteCalendar(id: string) {
      calendars.delete(id);
    },
    /** Later consents come from another Google account, which sees none of these calendars. */
    switchAccount() {
      calendars.clear();
    },
    calendarIds() {
      return [...calendars.keys()];
    },
    calendar(id: string) {
      return calendars.get(id);
    },
    /** The events he would see, in time order. */
    visibleEvents(calendarId: string) {
      return [...(calendars.get(calendarId)?.events.entries() ?? [])]
        .filter(([, e]) => e.status === "confirmed")
        .map(([id, e]) => ({ id, ...e }))
        .sort((a, b) => a.start.getTime() - b.start.getTime());
    },
  };
}

export type FakeGoogleCalendar = ReturnType<typeof createFakeGoogleCalendar>;
