import { loadJobConfig } from "./config.js";
import { runNightlyPing } from "./packages/jobs/index.js";
import { createTelegramClient } from "./packages/messaging/index.js";
import { createDb } from "./packages/store/index.js";

const config = loadJobConfig();
const db = createDb(config.databaseUrl);
try {
  const outcome = await runNightlyPing(
    {
      db,
      telegram: createTelegramClient(config.telegramBotToken),
      telegramUserId: config.telegramAllowedUserId,
      timezone: config.timezone,
      pingTime: config.nightlyPingTime,
    },
    new Date()
  );
  console.log(`nightly ping: ${outcome}`);
} finally {
  await db.destroy();
}
