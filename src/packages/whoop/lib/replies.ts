import { appendAudit, type Tx } from "../../store/index.js";
import {
  getWhoopConnection,
  pendingStrainQuestion,
  setStrainTarget,
} from "../../store/whoop.js";
import { parseStrainTarget, round1, strainNeeded } from "../strain.js";
import { startWhoopConnect } from "./connect.js";
import { openDay, strainProgress } from "./progress.js";
import type { WhoopApp } from "./types.js";

/** WHOOP settings for the bot: the app, or the variables still missing. */
export type WhoopSetup = { app: WhoopApp } | { app: null; missing: string[] };

// His answer counts for the question asked this morning, not an older one.
const ANSWER_WINDOW_MS = 20 * 60 * 60_000;

/** The reply to /whoop: a one-time consent link. */
export async function whoopCommand(
  tx: Tx,
  userId: number,
  setup: WhoopSetup,
  now: Date
): Promise<string> {
  if (!setup.app) {
    return `WHOOP isn't set up yet. Missing: ${setup.missing.join(", ")}. See "Connect WHOOP" in the README.`;
  }
  const url = await startWhoopConnect(tx, userId, setup.app, now);
  const connection = await getWhoopConnection(tx, userId);
  const intro =
    connection?.status === "connected"
      ? "WHOOP is already connected. To connect it again, open this link within 15 minutes:"
      : "Open this link within 15 minutes and allow access to connect WHOOP:";
  return `${intro}\n${url}`;
}

/** The reply to /strain, or to /strain <target>. */
export async function strainCommand(
  tx: Tx,
  userId: number,
  args: string,
  now: Date
): Promise<string> {
  if (!(await getWhoopConnection(tx, userId))) {
    return "WHOOP isn't connected. Send /whoop to connect it.";
  }
  if (args.trim() === "") {
    return (await strainProgress(tx, userId)) ?? "";
  }
  const target = parseStrainTarget(args);
  if (target === null) {
    return "Send the strain target from the WHOOP app as a number from 0.1 to 21, like /strain 12.4.";
  }
  const day = await openDay(tx, userId);
  if (!day) {
    return "WHOOP hasn't started today's cycle yet, so there's no day to set a target for. Try again after the next sync.";
  }
  return saveTarget(tx, userId, day, target, now);
}

/**
 * Takes a bare number as the answer to this morning's target question.
 * Returns null when the text isn't one, so the message is handled as usual.
 */
export async function answerStrainQuestion(
  tx: Tx,
  userId: number,
  text: string,
  now: Date
): Promise<string | null> {
  const target = parseStrainTarget(text);
  if (target === null) return null;
  const pending = await pendingStrainQuestion(
    tx,
    userId,
    new Date(now.getTime() - ANSWER_WINDOW_MS)
  );
  if (!pending) return null;
  const day = await openDay(tx, userId);
  const strain = day?.cycleId === pending.cycleId ? day.strain : null;
  return saveTarget(tx, userId, { ...pending, strain }, target, now);
}

async function saveTarget(
  tx: Tx,
  userId: number,
  day: { localDate: string; cycleId: string; strain: number | null },
  target: number,
  now: Date
): Promise<string> {
  await setStrainTarget(tx, userId, day, target, now);
  await appendAudit(tx, {
    userId,
    actor: "user_via_telegram",
    action: "strain_target_set",
    details: { date: day.localDate, cycleId: day.cycleId, target },
  });
  const needed = strainNeeded(target);
  const strain = round1(day.strain ?? 0);
  const rest =
    strain >= needed
      ? `You're at ${strain.toFixed(1)}: goal met.`
      : `You're at ${strain.toFixed(1)}, ${round1(needed - strain).toFixed(1)} to go.`;
  return `Today's strain target is ${target.toFixed(1)}, so the goal is ${needed.toFixed(1)} (75%). ${rest}`;
}
