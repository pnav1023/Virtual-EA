import { createTelegramApi } from "./lib/telegram-api.js";

/** Bot administration (webhook and command menu), done at startup, not per update. */
export function createTelegramAdmin(botToken: string) {
  const api = createTelegramApi(botToken);
  return {
    setWebhook: api.setWebhook,
    setCommands: api.setCommands,
    getWebhookInfo: api.getWebhookInfo,
  };
}
