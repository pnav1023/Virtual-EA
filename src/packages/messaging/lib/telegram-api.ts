const API_BASE = "https://api.telegram.org";

export function createTelegramApi(botToken: string) {
  async function call<T = unknown>(
    method: string,
    body: Record<string, unknown>
  ): Promise<T> {
    const res = await fetch(`${API_BASE}/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: T;
    };
    if (!res.ok || json.ok !== true) {
      // The URL holds the bot token, so it is never included in the error.
      throw new Error(
        `Telegram ${method} failed: ${res.status} ${json.description ?? ""}`.trim()
      );
    }
    return json.result as T;
  }

  return {
    async sendMessage(chatId: number, text: string) {
      await call("sendMessage", { chat_id: chatId, text });
    },
    async setWebhook(url: string, secretToken: string) {
      await call("setWebhook", {
        url,
        secret_token: secretToken,
        allowed_updates: ["message"],
      });
    },
    async setCommands(commands: { command: string; description: string }[]) {
      await call("setMyCommands", { commands });
    },
    getWebhookInfo() {
      return call<{
        url: string;
        pending_update_count: number;
        last_error_date?: number;
        last_error_message?: string;
      }>("getWebhookInfo", {});
    },
  };
}
