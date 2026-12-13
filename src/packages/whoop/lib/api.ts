import { z } from "zod";
import {
  WhoopAuthError,
  type WhoopApp,
  type WhoopClient,
  type WhoopCycle,
  type WhoopRecovery,
  type WhoopTokenSet,
  type WhoopWorkout,
} from "./types.js";

const API = "https://api.prod.whoop.com/developer";
export const AUTHORIZE_URL = "https://api.prod.whoop.com/oauth/oauth2/auth";
const TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
// read:sleep isn't used yet; asking now saves a second consent for WHOOP sleep.
export const WHOOP_SCOPES =
  "offline read:cycles read:recovery read:workout read:sleep";

// Only the fields the assistant reads; unknown fields are ignored.
const scoreState = z.enum(["SCORED", "PENDING_SCORE", "UNSCORABLE"]);

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string().default(""),
});

const cycleSchema = z.object({
  id: z.number().int(),
  start: z.string(),
  end: z.string().nullish(),
  timezone_offset: z.string(),
  score_state: scoreState,
  score: z
    .object({ strain: z.number(), kilojoule: z.number() })
    .partial()
    .nullish(),
});

const recoverySchema = z.object({
  cycle_id: z.number().int(),
  sleep_id: z.string(),
  score_state: scoreState,
  score: z
    .object({
      recovery_score: z.number(),
      user_calibrating: z.boolean(),
      resting_heart_rate: z.number(),
      hrv_rmssd_milli: z.number(),
    })
    .partial()
    .nullish(),
});

const workoutSchema = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  timezone_offset: z.string(),
  sport_name: z.string(),
  score_state: scoreState,
  score: z
    .object({
      strain: z.number(),
      kilojoule: z.number(),
      average_heart_rate: z.number(),
      max_heart_rate: z.number(),
      distance_meter: z.number(),
    })
    .partial()
    .nullish(),
});

const page = <T extends z.ZodType>(record: T) =>
  z.object({
    records: z.array(record),
    next_token: z.string().nullish(),
  });

/** WHOOP's API v2 over HTTPS. */
export function createWhoopApi(
  app: WhoopApp,
  fetchImpl: typeof fetch = fetch
): WhoopClient {
  async function token(params: Record<string, string>) {
    const res = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...params,
        client_id: app.clientId,
        client_secret: app.clientSecret,
      }),
    });
    // 400 and 401 mean the code or refresh token is no longer valid.
    if (res.status === 400 || res.status === 401) {
      throw new WhoopAuthError(`WHOOP token request failed: ${res.status}`);
    }
    if (!res.ok) throw new Error(`WHOOP token request failed: ${res.status}`);
    const t = tokenSchema.parse(await res.json());
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresInSeconds: t.expires_in,
      scope: t.scope,
    } satisfies WhoopTokenSet;
  }

  async function get(
    accessToken: string,
    path: string,
    query: Record<string, string> = {}
  ): Promise<unknown> {
    const url = new URL(`${API}${path}`);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const res = await fetchImpl(url, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401) {
      throw new WhoopAuthError(`WHOOP rejected the access token on ${path}`);
    }
    if (res.status === 404) return null;
    // Error bodies aren't logged: they can echo request details.
    if (!res.ok) throw new Error(`WHOOP ${path} failed: ${res.status}`);
    return res.json();
  }

  async function all<T extends z.ZodType>(
    accessToken: string,
    path: string,
    start: Date,
    record: T
  ): Promise<z.infer<T>[]> {
    const out: z.infer<T>[] = [];
    let nextToken: string | null | undefined;
    do {
      const body = page(record).parse(
        await get(accessToken, path, {
          start: start.toISOString(),
          limit: "25",
          ...(nextToken ? { nextToken } : {}),
        })
      );
      out.push(...body.records);
      nextToken = body.next_token;
    } while (nextToken);
    return out;
  }

  return {
    exchangeCode: (code) =>
      token({
        grant_type: "authorization_code",
        code,
        redirect_uri: app.redirectUri,
      }),
    refresh: (refreshToken) =>
      token({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope: "offline",
      }),
    async listCycles(accessToken, start) {
      const records = await all(accessToken, "/v2/cycle", start, cycleSchema);
      return records.map((c): WhoopCycle => ({
        id: String(c.id),
        start: new Date(c.start),
        end: c.end ? new Date(c.end) : null,
        timezoneOffset: c.timezone_offset,
        scoreState: c.score_state,
        strain: c.score?.strain ?? null,
        kilojoule: c.score?.kilojoule ?? null,
      }));
    },
    async getCycleRecovery(accessToken, cycleId) {
      const body = await get(accessToken, `/v2/cycle/${cycleId}/recovery`);
      if (body === null) return null;
      const r = recoverySchema.parse(body);
      return {
        cycleId: String(r.cycle_id),
        sleepId: r.sleep_id,
        scoreState: r.score_state,
        recoveryScore: r.score?.recovery_score ?? null,
        userCalibrating: r.score?.user_calibrating ?? false,
        restingHeartRate: r.score?.resting_heart_rate ?? null,
        hrvRmssdMilli: r.score?.hrv_rmssd_milli ?? null,
      } satisfies WhoopRecovery;
    },
    async listWorkouts(accessToken, start) {
      const records = await all(
        accessToken,
        "/v2/activity/workout",
        start,
        workoutSchema
      );
      return records.map((w): WhoopWorkout => ({
        id: w.id,
        start: new Date(w.start),
        end: new Date(w.end),
        timezoneOffset: w.timezone_offset,
        sportName: w.sport_name,
        scoreState: w.score_state,
        strain: w.score?.strain ?? null,
        kilojoule: w.score?.kilojoule ?? null,
        averageHeartRate: w.score?.average_heart_rate ?? null,
        maxHeartRate: w.score?.max_heart_rate ?? null,
        distanceMeter: w.score?.distance_meter ?? null,
      }));
    },
  };
}
