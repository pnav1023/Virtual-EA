import { loadJobConfig } from "./config.js";
import { runNightlyPing, runWeeklyPlan } from "./packages/jobs/index.js";
import { createTelegramClient } from "./packages/messaging/index.js";
import { createDb } from "./packages/store/index.js";

// The scheduled jobs share one cron service: each checks the local time and
// its own claim, so running them all every 15 minutes is safe.
const config = loadJobConfig();
const db = createDb(config.databaseUrl);
const telegram = createTelegramClient(config.telegramBotToken);
const now = new Date();
try {
  const ping = await runNightlyPing(
    {
      db,
      telegram,
      telegramUserId: config.telegramAllowedUserId,
      timezone: config.timezone,
      pingTime: config.nightlyPingTime,
    },
    now
  );
  console.log(`nightly ping: ${ping}`);
  const week = await runWeeklyPlan(
    { db, telegram, telegramUserId: config.telegramAllowedUserId },
    now
  );
  console.log(`weekly plan: ${week}`);
} finally {
  await db.destroy();
}
