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

  it("leaves WHOOP off when its variables are unset or empty", () => {
    expect(
      loadJobConfig({
        ...validEnv,
        WHOOP_CLIENT_ID: "",
        WHOOP_CLIENT_SECRET: "",
      }).whoop
    ).toEqual({
      app: null,
      missing: ["WHOOP_CLIENT_ID", "WHOOP_CLIENT_SECRET", "WHOOP_REDIRECT_URI"],
    });
  });

  it("turns WHOOP on when all three variables are set", () => {
    const env = {
      ...validEnv,
      WHOOP_CLIENT_ID: "id",
      WHOOP_CLIENT_SECRET: "secret",
      WHOOP_REDIRECT_URI: "https://ea.example.com/whoop/callback",
    };

    expect(loadConfig(env).whoop).toEqual({
      app: {
        clientId: "id",
        clientSecret: "secret",
        redirectUri: "https://ea.example.com/whoop/callback",
      },
    });
    expect(() =>
      loadConfig({ ...env, WHOOP_REDIRECT_URI: "http://ea.example.com/cb" })
    ).toThrow(/WHOOP_REDIRECT_URI/);
  });

  it("rejects an unknown timezone", () => {
    expect(() =>
      loadConfig({ ...validEnv, USER_TIMEZONE: "Mars/Olympus" })
    ).toThrow(/USER_TIMEZONE/);
  });
});
