import {
  WhoopAuthError,
  type WhoopClient,
  type WhoopCycle,
  type WhoopRecovery,
  type WhoopTokenSet,
  type WhoopWorkout,
} from "./index.js";

/**
 * An in-memory WHOOP. Like the real one, it rotates tokens: a refresh
 * invalidates the old pair, and spending an old refresh token fails.
 */
export function createFakeWhoop(opts: { expiresInSeconds?: number } = {}) {
  const expiresInSeconds = opts.expiresInSeconds ?? 3600;
  let issued = 0;
  let access: string | null = null;
  let refreshToken: string | null = null;
  let revoked = false;

  const state = {
    cycles: [] as WhoopCycle[],
    recoveries: [] as WhoopRecovery[],
    workouts: [] as WhoopWorkout[],
    calls: { exchange: 0, refresh: 0, api: 0 },
    /** The code WHOOP accepts on the callback. */
    validCode: "good-code",
    /** Makes every token WHOOP issued invalid, as if access was revoked. */
    revoke() {
      revoked = true;
      access = null;
      refreshToken = null;
    },
    get accessToken() {
      return access;
    },
  };

  function issue(): WhoopTokenSet {
    issued++;
    access = `access-${issued}`;
    refreshToken = `refresh-${issued}`;
    return {
      accessToken: access,
      refreshToken,
      expiresInSeconds,
      scope: "offline read:cycles read:recovery read:workout read:sleep",
    };
  }

  function authorize(token: string) {
    state.calls.api++;
    if (revoked || token !== access) {
      throw new WhoopAuthError("WHOOP rejected the access token");
    }
  }

  const client: WhoopClient = {
    async exchangeCode(code) {
      state.calls.exchange++;
      if (code !== state.validCode) throw new WhoopAuthError("bad code");
      revoked = false;
      return issue();
    },
    async refresh(token) {
      state.calls.refresh++;
      // Gives a concurrent caller time to race this one.
      await new Promise((r) => setTimeout(r, 25));
      if (revoked || token !== refreshToken) {
        throw new WhoopAuthError("refresh token already used or revoked");
      }
      return issue();
    },
    async listCycles(token, start) {
      authorize(token);
      return state.cycles
        .filter((c) => c.start >= start)
        .sort((a, b) => b.start.getTime() - a.start.getTime());
    },
    async getCycleRecovery(token, cycleId) {
      authorize(token);
      return state.recoveries.find((r) => r.cycleId === cycleId) ?? null;
    },
    async listWorkouts(token, start) {
      authorize(token);
      return state.workouts
        .filter((w) => w.start >= start)
        .sort((a, b) => b.start.getTime() - a.start.getTime());
    },
  };

  return Object.assign(state, client);
}

export type FakeWhoop = ReturnType<typeof createFakeWhoop>;
