import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createTelegramAdmin } from "./packages/messaging/admin.js";
import { createTelegramClient } from "./packages/messaging/index.js";
import { createDb } from "./packages/store/index.js";
import { createWhoopClient } from "./packages/whoop/index.js";
import { registerBotOnStartup } from "./register-bot.js";

const config = loadConfig();
const db = createDb(config.databaseUrl);
const app = buildApp({
  db,
  telegram: createTelegramClient(config.telegramBotToken),
  config,
  whoop: config.whoop.app ? createWhoopClient(config.whoop.app) : null,
});

async function shutdown() {
  await app.close();
  await db.destroy();
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());

await app.listen({ host: "0.0.0.0", port: config.port });

void registerBotOnStartup(
  createTelegramAdmin(config.telegramBotToken),
  {
    domain: process.env.RAILWAY_PUBLIC_DOMAIN,
    secret: config.telegramWebhookSecret,
  },
  app.log
);
