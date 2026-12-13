import { describe, expect, it } from "vitest";
import { loadConfig, loadJobConfig } from "../src/config.js";

const validEnv = {
  DATABASE_URL: "postgres://localhost/db",
  TELEGRAM_BOT_TOKEN: "123:abc",
  TELEGRAM_ALLOWED_USER_ID: "111222333",
  TELEGRAM_WEBHOOK_SECRET: "a_valid-secret",
};

describe("configuration", () => {
  it("applies defaults for timezone, ping time and port", () => {
    expect(loadConfig(validEnv)).toMatchObject({
      port: 3000,
      telegramAllowedUserId: 111222333,
      timezone: "America/New_York",
      nightlyPingTime: "21:00",
    });
  });

  it("names invalid variables without echoing secret values", () => {
    const secret = "has spaces & symbols!";
    const load = () =>
      loadConfig({ ...validEnv, TELEGRAM_WEBHOOK_SECRET: secret });

    expect(load).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
    expect(load).not.toThrow(secret);
  });

  it("lets scheduled jobs run without the webhook secret", () => {
    const { TELEGRAM_WEBHOOK_SECRET: _omit, ...jobEnv } = validEnv;

    expect(loadJobConfig(jobEnv).telegramAllowedUserId).toBe(111222333);
    expect(() => loadConfig(jobEnv)).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
  });

  it("rejects an unknown timezone", () => {
    expect(() =>
      loadConfig({ ...validEnv, USER_TIMEZONE: "Mars/Olympus" })
    ).toThrow(/USER_TIMEZONE/);
  });
});
