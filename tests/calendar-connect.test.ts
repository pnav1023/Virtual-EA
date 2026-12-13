import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createFakeTelegram } from "../src/packages/messaging/fake.js";
import {
  listAuditEvents,
  rawGoogleConnection,
} from "../src/packages/store/testing.js";
import {
  callback,
  connectCalendar,
  send,
  stateFrom,
} from "./support/calendar.js";
import {
  ALLOWED_USER_ID,
  WEBHOOK_SECRET,
  testConfig,
  textUpdate,
  useHarness,
} from "./support/harness.js";

const ctx = useHarness();
const NOW = "2026-12-14T04:30:00Z";
const minutesAfter = (iso: string, minutes: number) =>
  new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();

describe("connecting Google Calendar", () => {
  it("/calendar sends a one-time consent link", async () => {
    const reply = await send(ctx, "/calendar", NOW);

    expect(reply).toMatch(
      /^Open this link to connect Google Calendar\. It works once, for 15 minutes:\nhttps:\/\/accounts\.google\.test\/auth\?state=[\w-]{32}$/
    );
  });

  it("stores the connection, tells him on Telegram and starts publishing", async () => {
    const state = stateFrom(await send(ctx, "/calendar", NOW));
    ctx.google.allowCode("good-code");

    const res = await callback(ctx, { code: "good-code", state }, NOW);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(
      "Google Calendar is connected. Your plan will appear on the Virtual EA calendar shortly. You can close this tab."
    );
    expect(ctx.telegram.sent.at(-1)!.text).toMatch(
      /^Google Calendar is connected\. I'm putting your plan on a new calendar named "Virtual EA"/
    );
    expect(await Promise.all(ctx.background)).toEqual(["no_settings"]);
    expect((await rawGoogleConnection(ctx.db, ALLOWED_USER_ID))?.status).toBe(
      "connected"
    );
    expect(
      (await listAuditEvents(ctx.db, ALLOWED_USER_ID)).find(
        (e) => e.action === "google_calendar_connected"
      )?.actor
    ).toBe("user_via_telegram");
  });

  it("accepts each link once", async () => {
    const state = stateFrom(await send(ctx, "/calendar", NOW));
    ctx.google.allowCode("good-code");
    ctx.google.allowCode("second-code");
    await callback(ctx, { code: "good-code", state }, NOW);

    const again = await callback(ctx, { code: "second-code", state }, NOW);

    expect(again.statusCode).toBe(400);
    expect(again.body).toMatch(/^This link has expired or was already used/);
  });

  it("rejects an expired or unknown link without calling Google", async () => {
    const state = stateFrom(await send(ctx, "/calendar", NOW));
    ctx.google.allowCode("good-code");

    const late = await callback(
      ctx,
      { code: "good-code", state },
      minutesAfter(NOW, 16)
    );
    const unknown = await callback(
      ctx,
      { code: "good-code", state: "made-up" },
      NOW
    );

    expect([late.statusCode, unknown.statusCode]).toEqual([400, 400]);
    expect(await rawGoogleConnection(ctx.db, ALLOWED_USER_ID)).toBeUndefined();
    // The code was never spent.
    await expect(ctx.google.exchangeCode("good-code")).resolves.toBeDefined();
  });

  it("stores nothing when he declines or unticks calendar access", async () => {
    const declined = await callback(
      ctx,
      {
        error: "access_denied",
        state: stateFrom(await send(ctx, "/calendar", NOW)),
      },
      NOW
    );
    ctx.google.allowCode(
      "narrow-code",
      "https://www.googleapis.com/auth/calendar.freebusy"
    );
    const unticked = await callback(
      ctx,
      {
        code: "narrow-code",
        state: stateFrom(await send(ctx, "/calendar", NOW)),
      },
      NOW
    );

    expect(declined.body).toMatch(/^Google Calendar access wasn't granted/);
    expect(unticked.statusCode).toBe(400);
    expect(unticked.body).toMatch(
      /needs permission to manage the calendars it creates/
    );
    expect(await rawGoogleConnection(ctx.db, ALLOWED_USER_ID)).toBeUndefined();
  });

  it("/calendar shows the sync status once connected", async () => {
    await connectCalendar(ctx, NOW);

    expect(await send(ctx, "/calendar", minutesAfter(NOW, 1))).toMatch(
      /^Google Calendar is connected and up to date: 0 upcoming events\.\n\nTo connect a different Google account, open this link\./
    );
  });

  it("names the missing variables when Google isn't configured", async () => {
    const telegram = createFakeTelegram();
    const app = buildApp({
      db: ctx.db,
      telegram,
      config: testConfig,
      calendar: {
        ready: false,
        missing: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      },
      logger: false,
      now: () => new Date(NOW),
    });
    await app.inject({
      method: "POST",
      url: "/telegram/webhook",
      headers: { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
      payload: textUpdate({ updateId: 77, text: "/calendar" }),
    });
    const res = await app.inject({
      method: "GET",
      url: "/google/callback?code=x&state=y",
    });
    await app.close();

    expect(telegram.sent[0]!.text).toBe(
      "Google Calendar isn't set up yet: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET aren't set in Railway."
    );
    expect(res.statusCode).toBe(404);
  });
});
