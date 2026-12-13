import { describe, expect, it } from "vitest";
import {
  BOT_COMMANDS,
  registerBot,
  registerBotOnStartup,
} from "../src/register-bot.js";

function fakeAdmin({ failWith }: { failWith?: string } = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const record =
    (method: string) =>
    async (...args: unknown[]) => {
      if (failWith) throw new Error(failWith);
      calls.push({ method, args });
    };
  return {
    calls,
    setWebhook: record("setWebhook"),
    setCommands: record("setCommands"),
  };
}

function fakeLog() {
  const lines: { level: string; obj: object; msg: string }[] = [];
  return {
    lines,
    info: (obj: object, msg: string) => lines.push({ level: "info", obj, msg }),
    warn: (obj: object, msg: string) => lines.push({ level: "warn", obj, msg }),
  };
}

describe("registering the bot with Telegram", () => {
  it("sets the webhook with the secret token, then the command menu", async () => {
    const admin = fakeAdmin();

    const url = await registerBot(admin, {
      baseUrl: "https://web.example.app/",
      secret: "s3cret",
    });

    expect(url).toBe("https://web.example.app/telegram/webhook");
    expect(admin.calls).toEqual([
      { method: "setWebhook", args: [url, "s3cret"] },
      { method: "setCommands", args: [BOT_COMMANDS] },
    ]);
  });

  it("refuses a URL that isn't https", async () => {
    await expect(
      registerBot(fakeAdmin(), { baseUrl: "http://x.app", secret: "s" })
    ).rejects.toThrow(/https/);
  });
});

describe("registering the bot on startup", () => {
  it("registers at the Railway public domain", async () => {
    const admin = fakeAdmin();
    const log = fakeLog();

    const outcome = await registerBotOnStartup(
      admin,
      { domain: "web-production-1.up.railway.app", secret: "s3cret" },
      log
    );

    expect(outcome).toBe("registered");
    expect(admin.calls[0]).toEqual({
      method: "setWebhook",
      args: [
        "https://web-production-1.up.railway.app/telegram/webhook",
        "s3cret",
      ],
    });
  });

  it("does nothing without a public domain", async () => {
    const admin = fakeAdmin();

    const outcome = await registerBotOnStartup(
      admin,
      { domain: undefined, secret: "s3cret" },
      fakeLog()
    );

    expect(outcome).toBe("skipped");
    expect(admin.calls).toEqual([]);
  });

  it("logs a Telegram error instead of throwing", async () => {
    const log = fakeLog();

    const outcome = await registerBotOnStartup(
      fakeAdmin({ failWith: "Telegram setWebhook failed: 401 Unauthorized" }),
      { domain: "web.example.app", secret: "s3cret" },
      log
    );

    expect(outcome).toBe("failed");
    expect(log.lines).toEqual([
      expect.objectContaining({
        level: "warn",
        obj: { err: "Telegram setWebhook failed: 401 Unauthorized" },
      }),
    ]);
  });
});
