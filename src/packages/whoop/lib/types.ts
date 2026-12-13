/** The registered WHOOP app. All three come from the environment. */
export type WhoopApp = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type ScoreState = "SCORED" | "PENDING_SCORE" | "UNSCORABLE";

export type WhoopTokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  scope: string;
};

/** A physiological cycle: one WHOOP day, from falling asleep to falling asleep. */
export type WhoopCycle = {
  id: string;
  start: Date;
  /** Null while the cycle is in progress. */
  end: Date | null;
  timezoneOffset: string;
  scoreState: ScoreState;
  strain: number | null;
  kilojoule: number | null;
};

export type WhoopRecovery = {
  cycleId: string;
  sleepId: string;
  scoreState: ScoreState;
  recoveryScore: number | null;
  userCalibrating: boolean;
  restingHeartRate: number | null;
  hrvRmssdMilli: number | null;
};

export type WhoopWorkout = {
  id: string;
  start: Date;
  end: Date;
  timezoneOffset: string;
  sportName: string;
  scoreState: ScoreState;
  strain: number | null;
  kilojoule: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  distanceMeter: number | null;
};

/** The token was rejected: the user has to connect WHOOP again. */
export class WhoopAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WhoopAuthError";
  }
}

/** The WHOOP adapter. The real one calls WHOOP; tests use `fake.ts`. */
export interface WhoopClient {
  exchangeCode(code: string): Promise<WhoopTokenSet>;
  /** Spends the refresh token: WHOOP invalidates it and returns a new pair. */
  refresh(refreshToken: string): Promise<WhoopTokenSet>;
  /** Cycles that started at or after `start`, newest first. */
  listCycles(accessToken: string, start: Date): Promise<WhoopCycle[]>;
  /** Null when WHOOP has no recovery for the cycle yet. */
  getCycleRecovery(
    accessToken: string,
    cycleId: string
  ): Promise<WhoopRecovery | null>;
  /** Workouts that started at or after `start`, newest first. */
  listWorkouts(accessToken: string, start: Date): Promise<WhoopWorkout[]>;
}
