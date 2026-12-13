// Registers this service's webhook and command menu with Telegram. The web
// service already does this each time it starts; this is the manual fallback.
// Run it inside the Railway web service (`railway ssh`), where the bot token,
// the webhook secret and RAILWAY_PUBLIC_DOMAIN are already set:
// `npm run telegram:set-webhook`.
// Pass a base URL as the first argument to override RAILWAY_PUBLIC_DOMAIN.
import { loadConfig } from "./config.js";
import { createTelegramAdmin } from "./packages/messaging/admin.js";
import { registerBot } from "./register-bot.js";

const config = loadConfig();
const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
const baseUrl = process.argv[2] ?? (domain ? `https://${domain}` : undefined);
if (!baseUrl) {
  throw new Error(
    "Need an https base URL: set RAILWAY_PUBLIC_DOMAIN or pass one as an argument"
  );
}

const admin = createTelegramAdmin(config.telegramBotToken);
await registerBot(admin, { baseUrl, secret: config.telegramWebhookSecret });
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
