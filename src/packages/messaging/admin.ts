import { createTelegramApi } from "./lib/telegram-api.js";

/** One-off bot administration (webhook and command menu), not used while serving. */
export function createTelegramAdmin(botToken: string) {
  const api = createTelegramApi(botToken);
  return {
    setWebhook: api.setWebhook,
    setCommands: api.setCommands,
    getWebhookInfo: api.getWebhookInfo,
  };
}
