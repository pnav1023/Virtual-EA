import type { TelegramClient } from "./index.js";

export type SentMessage = { chatId: number; text: string };

/** An in-memory Telegram that records what the bot sent. */
export function createFakeTelegram(): TelegramClient & {
  sent: SentMessage[];
  failNextSend(): void;
} {
  const sent: SentMessage[] = [];
  let nextError: Error | null = null;
  return {
    sent,
    failNextSend() {
      nextError = new Error("Telegram unavailable");
    },
    async sendMessage(chatId, text) {
      if (nextError) {
        const error = nextError;
        nextError = null;
        throw error;
      }
      sent.push({ chatId, text });
    },
  };
}
