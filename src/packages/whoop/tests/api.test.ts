import { describe, expect, it } from "vitest";
import { WhoopAuthError, createWhoopClient } from "../index.js";

type Call = { url: string; init: RequestInit | undefined };

// Answers with the queued responses in order and records each request.
function stubFetch(responses: Response[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const app = {
  clientId: "cid",
  clientSecret: "secret",
  redirectUri: "https://ea.example.test/whoop/callback",
};

describe("WHOOP API adapter", () => {
  it("refreshes with the offline scope and returns the rotated pair", async () => {
    const { calls, fetchImpl } = stubFetch([
      json({
        access_token: "a2",
        refresh_token: "r2",
        expires_in: 3600,
        scope: "offline read:cycles",
        token_type: "bearer",
      }),
    ]);

    const tokens = await createWhoopClient(app, fetchImpl).refresh("r1");

    expect(tokens).toEqual({
      accessToken: "a2",
      refreshToken: "r2",
      expiresInSeconds: 3600,
      scope: "offline read:cycles",
    });
    expect(calls[0]?.url).toBe("https://api.prod.whoop.com/oauth/oauth2/token");
    expect(
      Object.fromEntries(new URLSearchParams(String(calls[0]?.init?.body)))
    ).toEqual({
      grant_type: "refresh_token",
      refresh_token: "r1",
      scope: "offline",
      client_id: "cid",
      client_secret: "secret",
    });
  });

  it("reports a spent refresh token as lost access", async () => {
    const { fetchImpl } = stubFetch([json({ error: "invalid_grant" }, 400)]);

    await expect(
      createWhoopClient(app, fetchImpl).refresh("old")
    ).rejects.toBeInstanceOf(WhoopAuthError);
  });

  it("follows next_token through every page of cycles", async () => {
    const cycle = (id: number) => ({
      id,
      user_id: 1,
      created_at: "2026-12-14T04:30:00.000Z",
      updated_at: "2026-12-14T13:00:00.000Z",
      start: "2026-12-14T04:30:00.000Z",
      end: id === 2 ? null : "2026-12-14T04:30:00.000Z",
      timezone_offset: "-05:00",
      score_state: "SCORED",
      score: {
        strain: 4.04,
        kilojoule: 3100,
        average_heart_rate: 60,
        max_heart_rate: 120,
      },
    });
    const { calls, fetchImpl } = stubFetch([
      json({ records: [cycle(2)], next_token: "page2" }),
      json({ records: [cycle(1)] }),
    ]);

    const cycles = await createWhoopClient(app, fetchImpl).listCycles(
      "token",
      new Date("2026-12-12T13:05:00Z")
    );

    expect(cycles.map((c) => [c.id, c.end, c.strain])).toEqual([
      ["2", null, 4.04],
      ["1", new Date("2026-12-14T04:30:00.000Z"), 4.04],
    ]);
    const second = new URL(calls[1]?.url ?? "");
    expect(second.pathname).toBe("/developer/v2/cycle");
    expect(Object.fromEntries(second.searchParams)).toEqual({
      start: "2026-12-12T13:05:00.000Z",
      limit: "25",
      nextToken: "page2",
    });
    expect(calls[0]?.init?.headers).toEqual({
      authorization: "Bearer token",
    });
  });

  it("returns no recovery when WHOOP has none for the cycle yet", async () => {
    const { fetchImpl } = stubFetch([json({}, 404)]);

    expect(
      await createWhoopClient(app, fetchImpl).getCycleRecovery("token", "2")
    ).toBeNull();
  });

  it("reports a rejected access token", async () => {
    const { fetchImpl } = stubFetch([json({}, 401)]);

    await expect(
      createWhoopClient(app, fetchImpl).listWorkouts("token", new Date())
    ).rejects.toBeInstanceOf(WhoopAuthError);
  });
});
