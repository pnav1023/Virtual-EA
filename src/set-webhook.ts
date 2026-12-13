// Registers this service's webhook with Telegram. Run it in the Render Shell of
// the web service, where the bot token, the webhook secret and
// RENDER_EXTERNAL_URL are already set: `npm run telegram:set-webhook`.
// Pass a base URL as the first argument to override RENDER_EXTERNAL_URL.
import { loadConfig } from "./config.js";
import { createTelegramAdmin } from "./packages/messaging/admin.js";

const config = loadConfig();
const baseUrl = process.argv[2] ?? process.env.RENDER_EXTERNAL_URL;
if (!baseUrl?.startsWith("https://")) {
  throw new Error(
    "Need an https base URL: set RENDER_EXTERNAL_URL or pass one as an argument"
  );
}

const admin = createTelegramAdmin(config.telegramBotToken);
const url = `${baseUrl.replace(/\/$/, "")}/telegram/webhook`;
await admin.setWebhook(url, config.telegramWebhookSecret);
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
