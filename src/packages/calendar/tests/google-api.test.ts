import { describe, expect, it } from "vitest";
import {
  CalendarApiError,
  CalendarNotFoundError,
  createGoogleCalendarClient,
  eventIdFor,
  GoogleAuthError,
} from "../index.js";

const app = {
  clientId: "client-id",
  clientSecret: "client-secret",
  redirectUri: "https://example.test/google/callback",
};

type Call = { method: string; url: string; body: string | null };

/** A fetch that answers each call with the next status (and body). */
function stubFetch(...responses: [number, unknown?][]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({
      method: init.method ?? "GET",
      url,
      body: init.body ? String(init.body) : null,
    });
    const [status, body] = responses.shift() ?? [500];
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
    });
  }) as unknown as typeof fetch;
  return { calls, client: createGoogleCalendarClient(app, fetchImpl) };
}

const event = {
  summary: "Bodyweight circuit",
  description: "3 rounds",
  start: new Date("2026-12-14T06:30:00Z"),
  end: new Date("2026-12-14T07:00:00Z"),
  timeZone: "Asia/Kolkata",
};

describe("Google Calendar adapter", () => {
  it("asks for offline access to app-created calendars and free/busy", () => {
    const url = new URL(stubFetch().client.authorizeUrl("st4te"));

    expect(url.origin + url.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-id",
      redirect_uri: "https://example.test/google/callback",
      response_type: "code",
      scope:
        "https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.freebusy",
      access_type: "offline",
      prompt: "consent",
      state: "st4te",
    });
  });

  it("exchanges a code and refreshes, keeping the refresh token optional", async () => {
    const { calls, client } = stubFetch(
      [
        200,
        {
          access_token: "a1",
          refresh_token: "r1",
          expires_in: 3599,
          scope: "s",
        },
      ],
      [200, { access_token: "a2", expires_in: 3599, scope: "s" }]
    );

    expect(await client.exchangeCode("the-code")).toEqual({
      accessToken: "a1",
      refreshToken: "r1",
      expiresInSeconds: 3599,
      scope: "s",
    });
    expect((await client.refresh("r1")).refreshToken).toBeNull();
    expect(
      calls.map((c) => Object.fromEntries(new URLSearchParams(c.body!)))
    ).toEqual([
      {
        client_id: "client-id",
        client_secret: "client-secret",
        grant_type: "authorization_code",
        code: "the-code",
        redirect_uri: "https://example.test/google/callback",
      },
      {
        client_id: "client-id",
        client_secret: "client-secret",
        grant_type: "refresh_token",
        refresh_token: "r1",
      },
    ]);
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token");
  });

  it("tells a bad client apart from revoked consent", async () => {
    const { client } = stubFetch([401, { error: "invalid_client" }]);

    const error = await client.refresh("r1").catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(GoogleAuthError);
    expect(error).toMatchObject({
      status: 401,
      message: "token refresh: invalid_client",
    });
  });

  it("reports a revoked refresh token as an auth error, with Google's code only", async () => {
    const { client } = stubFetch([
      400,
      {
        error: "invalid_grant",
        error_description: "Token has been expired or revoked.",
      },
    ]);

    const error = await client.refresh("r1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GoogleAuthError);
    expect((error as Error).message).toBe("token refresh: invalid_grant");
  });

  it("inserts an event with its own id, and updates it when the id exists", async () => {
    const { calls, client } = stubFetch([200], [409], [200]);

    await client.putEvent("tok", "cal@group", "abc123", event);
    await client.putEvent("tok", "cal@group", "abc123", event);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://www.googleapis.com/calendar/v3/calendars/cal%40group/events",
      "POST https://www.googleapis.com/calendar/v3/calendars/cal%40group/events",
      "PUT https://www.googleapis.com/calendar/v3/calendars/cal%40group/events/abc123",
    ]);
    expect(JSON.parse(calls[2]!.body!)).toEqual({
      id: "abc123",
      summary: "Bodyweight circuit",
      description: "3 rounds",
      start: { dateTime: "2026-12-14T06:30:00.000Z", timeZone: "Asia/Kolkata" },
      end: { dateTime: "2026-12-14T07:00:00.000Z", timeZone: "Asia/Kolkata" },
      status: "confirmed",
    });
  });

  it("sorts failures into a gone calendar, an auth error and a retryable error", async () => {
    const { client } = stubFetch(
      [404],
      [401],
      [503],
      [429],
      [403, { error: { errors: [{ reason: "rateLimitExceeded" }] } }]
    );
    const put = () =>
      client.putEvent("tok", "cal", "abc123", event).catch((e: unknown) => e);

    expect(await put()).toBeInstanceOf(CalendarNotFoundError);
    expect(await put()).toBeInstanceOf(GoogleAuthError);
    expect(await put()).toMatchObject({ status: 503 });
    expect(await put()).toMatchObject({ status: 429 });
    expect(await put()).toMatchObject({ status: 403 });
  });

  it("treats an event that is already gone as deleted", async () => {
    const { client } = stubFetch([204], [410], [404], [500]);

    await client.deleteEvent("tok", "cal", "abc123");
    await client.deleteEvent("tok", "cal", "abc123");
    await client.deleteEvent("tok", "cal", "abc123");
    await expect(client.deleteEvent("tok", "cal", "abc123")).rejects.toThrow(
      CalendarApiError
    );
  });

  it("turns a network failure into a retryable error", async () => {
    const client = createGoogleCalendarClient(app, (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);

    await expect(
      client.createCalendar("tok", {
        summary: "s",
        description: "d",
        timeZone: "UTC",
      })
    ).rejects.toMatchObject({ status: null });
  });

  it("derives event ids in base32hex from block ids", () => {
    // RFC 4648 test vector: BASE32-HEX("foobar") = "CPNMUOJ1E8======".
    expect(eventIdFor("foobar")).toBe("cpnmuoj1e8");
    expect(eventIdFor("strength:1@2026-12-14")).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(eventIdFor("sleep:2026-12-14")).not.toBe(
      eventIdFor("sleep:2026-12-15")
    );
  });
});
