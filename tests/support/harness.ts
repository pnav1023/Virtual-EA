import { afterAll, beforeAll, beforeEach } from "vitest";
import { buildApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import {
  createFakeGoogleCalendar,
  type FakeGoogleCalendar,
} from "../../src/packages/calendar/fake.js";
import { createTokenCipher } from "../../src/packages/encryption/index.js";
import { createFakeTelegram } from "../../src/packages/messaging/fake.js";
import {
  createDb,
  migrateToLatest,
  type Db,
} from "../../src/packages/store/index.js";
import { resetForTests } from "../../src/packages/store/testing.js";

export const ALLOWED_USER_ID = 111222333;
export const STRANGER_USER_ID = 999888777;
export const WEBHOOK_SECRET = "test-secret_token-123";

export const testConfig: Config = {
  port: 0,
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgres://postgres:postgres@localhost:5432/virtual_ea_test",
  telegramBotToken: "test-token",
  telegramAllowedUserId: ALLOWED_USER_ID,
  telegramWebhookSecret: WEBHOOK_SECRET,
  timezone: "America/New_York",
  nightlyPingTime: "21:00",
  google: { app: null, missing: [] },
};

export const testCipher = createTokenCipher(Buffer.alloc(32, 9));

/** Wires a real test database and a fake Telegram into the app for each test. */
export function useHarness() {
  const ctx = {} as {
    db: Db;
    telegram: ReturnType<typeof createFakeTelegram>;
    app: ReturnType<typeof buildApp>;
    google: FakeGoogleCalendar;
    /** Work the app started in the background, such as the first calendar sync. */
    background: Promise<unknown>[];
    /** The app's clock. Tests set it before each request. */
    now: Date;
  };

  beforeAll(async () => {
    ctx.db = createDb(testConfig.databaseUrl);
    await migrateToLatest(ctx.db);
  });

  beforeEach(async () => {
    await resetForTests(ctx.db);
    ctx.telegram = createFakeTelegram();
    ctx.google = createFakeGoogleCalendar();
    ctx.background = [];
    ctx.now = new Date("2026-12-14T04:30:00Z");
    ctx.app = buildApp({
      db: ctx.db,
      telegram: ctx.telegram,
      config: testConfig,
      calendar: { ready: true, google: ctx.google, cipher: testCipher },
      background: (_name, task) => ctx.background.push(task()),
      logger: false,
      now: () => ctx.now,
    });
  });

  afterAll(async () => {
    await ctx.app?.close();
    await ctx.db?.destroy();
  });

  return ctx;
}

export function textUpdate(opts: {
  updateId: number;
  fromId?: number;
  text?: string;
  chatType?: string;
}) {
  const fromId = opts.fromId ?? ALLOWED_USER_ID;
  return {
    update_id: opts.updateId,
    message: {
      message_id: opts.updateId + 1000,
      date: 1765600000,
      from: { id: fromId, is_bot: false, first_name: "Pranav" },
      chat: {
        id: fromId,
        type: opts.chatType ?? "private",
        first_name: "Pranav",
      },
      ...(opts.text === undefined ? {} : { text: opts.text }),
    },
  };
}
