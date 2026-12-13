// Registers this service's webhook and command menu with Telegram. Run it
// inside the Railway web service (`railway ssh`), where the bot token, the webhook secret and
// RAILWAY_PUBLIC_DOMAIN are already set: `npm run telegram:set-webhook`.
// Pass a base URL as the first argument to override RAILWAY_PUBLIC_DOMAIN.
import { loadConfig } from "./config.js";
import { createTelegramAdmin } from "./packages/messaging/admin.js";

const config = loadConfig();
const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
const baseUrl = process.argv[2] ?? (domain ? `https://${domain}` : undefined);
if (!baseUrl?.startsWith("https://")) {
  throw new Error(
    "Need an https base URL: set RAILWAY_PUBLIC_DOMAIN or pass one as an argument"
  );
}

const admin = createTelegramAdmin(config.telegramBotToken);
const url = `${baseUrl.replace(/\/$/, "")}/telegram/webhook`;
await admin.setWebhook(url, config.telegramWebhookSecret);
await admin.setCommands([
  { command: "today", description: "Today's plan, hour by hour" },
  { command: "goals", description: "Your goals and how they're spread" },
  { command: "settings", description: "Timezone, review time, minimums" },
  { command: "help", description: "What the bot understands" },
]);
const info = await admin.getWebhookInfo();
console.log(
  JSON.stringify(
    {
      url: info.url,
      pendingUpdates: info.pending_update_count,
      lastError: info.last_error_message ?? null,
    },
    null,
    2
  )
);
