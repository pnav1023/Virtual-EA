import { createTelegramApi } from "./lib/telegram-api.js";

/** One-off bot administration (webhook registration), not used while serving. */
export function createTelegramAdmin(botToken: string) {
  const api = createTelegramApi(botToken);
  return { setWebhook: api.setWebhook, getWebhookInfo: api.getWebhookInfo };
}
