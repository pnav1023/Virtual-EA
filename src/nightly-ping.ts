import { calendarSetup } from "./calendar-setup.js";
import { loadJobConfig } from "./config.js";
import { runCalendarSync } from "./packages/calendar/index.js";
import { runNightlyPing, runWeeklyPlan } from "./packages/jobs/index.js";
import { createTelegramClient } from "./packages/messaging/index.js";
import { createDb } from "./packages/store/index.js";

// The scheduled jobs share one cron service, run every 15 minutes. Each job
// decides whether it is due and claims its run, and one job failing doesn't
// stop the others. The calendar sync runs last, so a new Sunday plan is
// published in the same run.
const config = loadJobConfig();
const db = createDb(config.databaseUrl);
const telegram = createTelegramClient(config.telegramBotToken);
const now = new Date();
const jobs: [string, () => Promise<string>][] = [
  [
    "nightly ping",
    () =>
      runNightlyPing(
        {
          db,
          telegram,
          telegramUserId: config.telegramAllowedUserId,
          timezone: config.timezone,
          pingTime: config.nightlyPingTime,
        },
        now
      ),
  ],
  [
    "weekly plan",
    () =>
      runWeeklyPlan(
        { db, telegram, telegramUserId: config.telegramAllowedUserId },
        now
      ),
  ],
];
const calendar = calendarSetup(config.google);
if (calendar.ready) {
  jobs.push([
    "calendar sync",
    () =>
      runCalendarSync(
        {
          db,
          google: calendar.google,
          cipher: calendar.cipher,
          telegram,
          telegramUserId: config.telegramAllowedUserId,
        },
        now
      ),
  ]);
}

let failed = false;
try {
  for (const [name, run] of jobs) {
    try {
      console.log(`${name}: ${await run()}`);
    } catch (error) {
      failed = true;
      console.error(`${name} failed: ${(error as Error).message}`);
    }
  }
} finally {
  await db.destroy();
}
if (failed) process.exitCode = 1;
