import { createTelegramApi } from "./lib/telegram-api.js";

export { parseUpdate, type IncomingMessage } from "./lib/update.js";

/** The bot's outbound surface. The real adapter calls Telegram; tests use `fake.ts`. */
export interface TelegramClient {
  sendMessage(chatId: number, text: string): Promise<void>;
}

export function createTelegramClient(botToken: string): TelegramClient {
  return createTelegramApi(botToken);
}
