import {
  CalendarApiError,
  CalendarNotFoundError,
  GoogleAuthError,
  type CalendarEvent,
  type GoogleApp,
  type GoogleCalendarClient,
  type GoogleTokenSet,
} from "./types.js";

export const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";

/** Create secondary calendars and manage their events, nothing else. */
export const CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.app.created";
/** Free/busy of his other calendars, used from slice 6; asked now so he consents once. */
export const FREEBUSY_SCOPE =
  "https://www.googleapis.com/auth/calendar.freebusy";

const TIMEOUT_MS = 15_000;

export function createGoogleApi(
  app: GoogleApp,
  fetchImpl: typeof fetch
): GoogleCalendarClient {
  async function call(
    url: string,
    init: RequestInit,
    what: string
  ): Promise<Response> {
    try {
      return await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new CalendarApiError(
        null,
        `${what}: ${(error as Error).name || "network error"}`
      );
    }
  }

  async function token(
    params: Record<string, string>,
    what: string
  ): Promise<GoogleTokenSet> {
    const res = await call(
      TOKEN_URL,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: app.clientId,
          client_secret: app.clientSecret,
          ...params,
        }),
      },
      what
    );
    // 400 is invalid_grant (revoked, expired or reused); 401 is a bad client.
    if (res.status === 400 || res.status === 401) {
      throw new GoogleAuthError(`${what}: ${await oauthError(res)}`);
    }
    if (!res.ok)
      throw new CalendarApiError(res.status, `${what}: ${res.status}`);
    const body = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope?: string;
    };
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? null,
      expiresInSeconds: body.expires_in,
      scope: body.scope ?? "",
    };
  }

  async function api(
    accessToken: string,
    method: string,
    path: string,
    what: string,
    body?: unknown
  ): Promise<Response> {
    return call(
      `${API}${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      what
    );
  }

  function fail(res: Response, what: string): never {
    if (res.status === 401) throw new GoogleAuthError(`${what}: 401`);
    throw new CalendarApiError(res.status, `${what}: ${res.status}`);
  }

  const eventPath = (calendarId: string, eventId?: string) =>
    `/calendars/${encodeURIComponent(calendarId)}/events${
      eventId ? `/${encodeURIComponent(eventId)}` : ""
    }`;

  return {
    authorizeUrl(state) {
      const url = new URL(AUTHORIZE_URL);
      url.search = new URLSearchParams({
        client_id: app.clientId,
        redirect_uri: app.redirectUri,
        response_type: "code",
        scope: `${CALENDAR_SCOPE} ${FREEBUSY_SCOPE}`,
        // offline + consent: Google returns a refresh token every time.
        access_type: "offline",
        prompt: "consent",
        state,
      }).toString();
      return url.toString();
    },

    exchangeCode(code) {
      return token(
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: app.redirectUri,
        },
        "token exchange"
      );
    },

    refresh(refreshToken) {
      return token(
        { grant_type: "refresh_token", refresh_token: refreshToken },
        "token refresh"
      );
    },

    async createCalendar(accessToken, calendar) {
      const res = await api(
        accessToken,
        "POST",
        "/calendars",
        "create calendar",
        calendar
      );
      if (!res.ok) fail(res, "create calendar");
      return ((await res.json()) as { id: string }).id;
    },

    async putEvent(accessToken, calendarId, eventId, event) {
      const body = { id: eventId, ...toGoogleEvent(event) };
      const insert = await api(
        accessToken,
        "POST",
        eventPath(calendarId),
        "insert event",
        body
      );
      if (insert.ok) return;
      // 403 without a rate-limit reason: the calendar belongs to another
      // account, e.g. after he reconnected with a different one.
      if (
        insert.status === 404 ||
        (insert.status === 403 && !(await isRateLimit(insert)))
      ) {
        throw new CalendarNotFoundError("the managed calendar is gone");
      }
      // 409: the id exists, possibly deleted. A full update replaces it and
      // status "confirmed" restores it.
      if (insert.status !== 409) fail(insert, "insert event");
      const update = await api(
        accessToken,
        "PUT",
        eventPath(calendarId, eventId),
        "update event",
        body
      );
      if (!update.ok) fail(update, "update event");
    },

    async deleteEvent(accessToken, calendarId, eventId) {
      const res = await api(
        accessToken,
        "DELETE",
        eventPath(calendarId, eventId),
        "delete event"
      );
      if (res.ok || res.status === 404 || res.status === 410) return;
      fail(res, "delete event");
    },
  };
}

function toGoogleEvent(e: CalendarEvent) {
  return {
    summary: e.summary,
    description: e.description ?? "",
    start: { dateTime: e.start.toISOString(), timeZone: e.timeZone },
    end: { dateTime: e.end.toISOString(), timeZone: e.timeZone },
    status: "confirmed",
  };
}

const RATE_LIMIT_REASONS = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "dailyLimitExceeded",
]);

async function isRateLimit(res: Response): Promise<boolean> {
  try {
    const body = (await res.clone().json()) as {
      error?: { errors?: { reason?: string }[] };
    };
    const reasons = body.error?.errors?.map((e) => e.reason) ?? [];
    return reasons.some((r) => r !== undefined && RATE_LIMIT_REASONS.has(r));
  } catch {
    return false;
  }
}

/** Google's error code only; its description can echo request details. */
async function oauthError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : String(res.status);
  } catch {
    return String(res.status);
  }
}
