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

  it("turns Google Calendar on only when all its variables are set", () => {
    const google = {
      GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "secret",
      GOOGLE_REDIRECT_URI: "https://example.test/google/callback",
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    };

    expect(loadConfig(validEnv).google).toEqual({
      app: null,
      missing: [
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "GOOGLE_REDIRECT_URI",
        "TOKEN_ENCRYPTION_KEY",
      ],
    });
    // Railway passes an unset shared variable as "".
    expect(
      loadJobConfig({ ...validEnv, ...google, GOOGLE_CLIENT_SECRET: "" }).google
    ).toEqual({ app: null, missing: ["GOOGLE_CLIENT_SECRET"] });
    expect(loadJobConfig({ ...validEnv, ...google }).google).toEqual({
      app: {
        clientId: "id.apps.googleusercontent.com",
        clientSecret: "secret",
        redirectUri: "https://example.test/google/callback",
      },
      encryptionKey: Buffer.alloc(32, 1),
    });
  });

  it("rejects an encryption key that isn't 32 bytes, without echoing it", () => {
    const key = Buffer.alloc(16, 1).toString("base64");
    const load = () => loadConfig({ ...validEnv, TOKEN_ENCRYPTION_KEY: key });

    expect(load).toThrow(/TOKEN_ENCRYPTION_KEY/);
    expect(load).not.toThrow(key);
  });

  it("rejects an unknown timezone", () => {
    expect(() =>
      loadConfig({ ...validEnv, USER_TIMEZONE: "Mars/Olympus" })
    ).toThrow(/USER_TIMEZONE/);
  });
});
