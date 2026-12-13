import { createWhoopApi } from "./lib/api.js";
import type { WhoopApp, WhoopClient } from "./lib/types.js";

export {
  completeWhoopConnect,
  type ConnectDeps,
  type ConnectOutcome,
} from "./lib/connect.js";
export { strainProgress } from "./lib/progress.js";
export {
  answerStrainQuestion,
  strainCommand,
  whoopCommand,
  type WhoopSetup,
} from "./lib/replies.js";
export {
  runWhoopSync,
  type WhoopSyncDeps,
  type WhoopSyncOutcome,
} from "./lib/sync.js";
export {
  WhoopAuthError,
  type ScoreState,
  type WhoopApp,
  type WhoopClient,
  type WhoopCycle,
  type WhoopRecovery,
  type WhoopTokenSet,
  type WhoopWorkout,
} from "./lib/types.js";

export function createWhoopClient(
  app: WhoopApp,
  fetchImpl: typeof fetch = fetch
): WhoopClient {
  return createWhoopApi(app, fetchImpl);
}
