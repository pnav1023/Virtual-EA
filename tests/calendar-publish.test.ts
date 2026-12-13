import { describe, expect, it } from "vitest";
import type { GoalConfig } from "../src/packages/goals/index.js";
import { applySeed } from "../src/packages/goals/seed.js";
import { runWeeklyPlan } from "../src/packages/jobs/index.js";
import { replanWeek } from "../src/packages/plans/index.js";
import { ensureUser, inTransaction } from "../src/packages/store/index.js";
import {
  listAuditEvents,
  listCalendarEvents,
  rawGoogleConnection,
} from "../src/packages/store/testing.js";
import {
  connectCalendar,
  managedEvents,
  send,
  sync,
} from "./support/calendar.js";
import { ALLOWED_USER_ID, useHarness } from "./support/harness.js";

const ctx = useHarness();

const meal = (key: string, label: string, duration: number) => ({
  key,
  label,
  window: null,
  durationMinutes: duration,
  minimumMinutes: duration,
});

// In India: one weekly goal, two sessions on weekdays two days apart.
const config: GoalConfig = {
  settings: {
    timezone: "Asia/Kolkata",
    weekStart: "monday",
    reviewTime: "21:00",
    transitionMinutes: 10,
    sleep: { window: null, durationMinutes: 480, minimumMinutes: 480 },
    meals: [
      meal("breakfast", "Breakfast", 30),
      meal("lunch", "Lunch", 45),
      meal("dinner", "Dinner", 45),
    ],
  },
  goals: [
    {
      key: "strength",
      label: "Strength training",
      measure: "sessions",
      unit: "sessions",
      period: "week",
      direction: "at_least",
      averagedOver: null,
      target: 2,
      priority: 2,
      status: "active",
      templates: ["home-strength"],
      spreading: {
        hint: "Weekdays, two days apart, afternoons",
        rules: {
          days: ["mon", "tue", "wed", "thu", "fri"],
          minRestDays: 2,
          maxPerDay: 1,
          preferredTime: "afternoon",
        },
      },
    },
  ],
  templates: [
    {
      key: "home-strength",
      label: "Bodyweight circuit",
      durationMinutes: 30,
      minimumMinutes: 30,
      splittable: false,
      energy: "normal",
      windows: [],
      location: null,
      prerequisites: [],
      instructions: "3 rounds: 10 push-ups, 15 squats, 10 lunges.",
    },
  ],
};

// 21:05 in India on Sunday Dec 13: the weekly plan is due.
const SUNDAY_NIGHT = "2026-12-13T15:35:00Z";
const minutesAfter = (iso: string, minutes: number) =>
  new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();

async function planTheWeek() {
  await applySeed(ctx.db, ALLOWED_USER_ID, config);
  await connectCalendar(ctx, "2026-12-13T15:00:00Z");
  expect(
    await runWeeklyPlan(
      { db: ctx.db, telegram: ctx.telegram, telegramUserId: ALLOWED_USER_ID },
      new Date(SUNDAY_NIGHT)
    )
  ).toBe("sent");
}

// 05:30 in India on Monday Dec 14, before the first block of the week.
const MONDAY_EARLY = "2026-12-14T00:00:00Z";

/** He drops the strength goal, and the rest of the week is replanned. */
async function dropStrength(nowIso: string) {
  await applySeed(ctx.db, ALLOWED_USER_ID, { ...config, goals: [] });
  await replan(nowIso);
}

async function replan(nowIso: string) {
  const replanned = await inTransaction(ctx.db, async (tx) =>
    replanWeek(tx, {
      userId: await ensureUser(tx, ALLOWED_USER_ID),
      now: new Date(nowIso),
      trigger: "week_command",
      actor: "user_via_seed",
    })
  );
  expect(replanned).toBe(true);
}

const syncAudits = async () =>
  (await listAuditEvents(ctx.db, ALLOWED_USER_ID))
    .filter((e) => e.action === "calendar_synced")
    .map((e) => e.details);

describe("publishing the week to the managed calendar", () => {
  it("publishes the Sunday plan to a calendar of its own, with only labels and instructions", async () => {
    await planTheWeek();

    expect(await sync(ctx, SUNDAY_NIGHT)).toBe("synced");

    const [calendarId] = ctx.google.calendarIds();
    expect(ctx.google.calendar(calendarId!)).toMatchObject({
      summary: "Virtual EA",
      timeZone: "Asia/Kolkata",
    });
    const events = managedEvents(ctx);
    expect(events).toHaveLength(30);
    expect(events.slice(0, 2)).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-v]+$/),
        summary: "Breakfast",
        description: null,
        start: new Date("2026-12-14T01:45:00Z"), // 07:15 IST
        end: new Date("2026-12-14T02:15:00Z"),
        timeZone: "Asia/Kolkata",
        status: "confirmed",
      },
      {
        id: expect.stringMatching(/^[0-9a-v]+$/),
        summary: "Bodyweight circuit",
        description: "3 rounds: 10 push-ups, 15 squats, 10 lunges.",
        start: new Date("2026-12-14T06:30:00Z"), // 12:00 IST
        end: new Date("2026-12-14T07:00:00Z"),
        timeZone: "Asia/Kolkata",
        status: "confirmed",
      },
    ]);
    expect(
      (await listCalendarEvents(ctx.db, ALLOWED_USER_ID)).every(
        (e) => e.state === "synced"
      )
    ).toBe(true);
    expect(await syncAudits()).toEqual([
      { upserted: 30, deleted: 0, failed: 0, lapsed: 0, skipped: 0 },
    ]);
  });

  it("creates no duplicates when it publishes again", async () => {
    await planTheWeek();
    await sync(ctx, SUNDAY_NIGHT);
    await sync(ctx, minutesAfter(SUNDAY_NIGHT, 15));
    // A new revision with the same blocks changes nothing on the calendar.
    await replan(MONDAY_EARLY);
    await sync(ctx, MONDAY_EARLY);

    expect(managedEvents(ctx)).toHaveLength(30);
    expect(ctx.google.calls).toMatchObject({ createCalendar: 1, putEvent: 30 });
    expect(await syncAudits()).toHaveLength(1);
  });

  it("pushes each event once when two syncs run at the same time", async () => {
    await planTheWeek();

    await Promise.all([sync(ctx, SUNDAY_NIGHT), sync(ctx, SUNDAY_NIGHT)]);

    expect(managedEvents(ctx)).toHaveLength(30);
    expect(ctx.google.calls).toMatchObject({ createCalendar: 1, putEvent: 30 });
  });

  it("follows a replan: removed sessions are deleted, elapsed events are left alone", async () => {
    await planTheWeek();
    await sync(ctx, SUNDAY_NIGHT);
    const before = managedEvents(ctx);

    // Wednesday 12:00 IST: he drops the strength goal and the week is replanned.
    const wednesday = "2026-12-16T06:30:00Z";
    await dropStrength(wednesday);
    await sync(ctx, wednesday);

    const after = managedEvents(ctx);
    const circuits = (events: typeof after) =>
      events
        .filter((e) => e.summary === "Bodyweight circuit")
        .map((e) => e.start.toISOString());
    // Monday's session had happened; Friday's is removed.
    expect(circuits(before)).toEqual([
      "2026-12-14T06:30:00.000Z",
      "2026-12-18T06:30:00.000Z",
    ]);
    expect(circuits(after)).toEqual(["2026-12-14T06:30:00.000Z"]);
    expect(after).toHaveLength(before.length - 1);
    expect(ctx.google.calls.deleteEvent).toBe(1);
  });

  it("keeps the plan and retries with backoff during an outage, and tells him once", async () => {
    await planTheWeek();
    ctx.google.goDown();

    expect(await sync(ctx, SUNDAY_NIGHT)).toBe("incomplete");
    expect(ctx.telegram.sent.at(-1)!.text).toMatch(/^Your week/);
    const firstTry = await listCalendarEvents(ctx.db, ALLOWED_USER_ID);
    expect(firstTry).toHaveLength(30);
    expect(firstTry[0]).toMatchObject({
      state: "retrying",
      attempts: 1,
      lastError: "fake Google is down",
    });

    // Backoff: not retried 5 minutes later, retried after 10.
    const attempts = async () =>
      (await listCalendarEvents(ctx.db, ALLOWED_USER_ID))[0]!.attempts;
    await sync(ctx, minutesAfter(SUNDAY_NIGHT, 5));
    expect(await attempts()).toBe(1);
    await sync(ctx, minutesAfter(SUNDAY_NIGHT, 15));
    expect(await attempts()).toBe(2);

    const notice = [
      "Calendar sync is incomplete: 30 changes haven't reached Google Calendar yet. Your plan is safe here, and I'll keep retrying.",
      "",
      "Until then, /week shows the current plan.",
    ].join("\n");
    expect(ctx.telegram.sent.at(-1)!.text).toBe(notice);

    // The next attempt waits 20 minutes, and brings no second notice.
    await sync(ctx, minutesAfter(SUNDAY_NIGHT, 30));
    expect(await attempts()).toBe(2);
    await sync(ctx, minutesAfter(SUNDAY_NIGHT, 40));
    expect(await attempts()).toBe(3);
    expect(ctx.telegram.sent.filter((m) => m.text === notice)).toHaveLength(1);

    // Once Google is back, the stored plan is published as it was.
    ctx.google.restore();
    expect(await sync(ctx, minutesAfter(SUNDAY_NIGHT, 90))).toBe("synced");
    expect(managedEvents(ctx)).toHaveLength(30);

    // A later outage gets its own notice.
    ctx.google.goDown();
    await dropStrength(MONDAY_EARLY);
    await sync(ctx, MONDAY_EARLY);
    await sync(ctx, minutesAfter(MONDAY_EARLY, 15));
    expect(ctx.telegram.sent.at(-1)!.text).toMatch(
      /^Calendar sync is incomplete: 2 changes haven't/
    );
  });

  describe("when an outage outlasts the start of a moved block", () => {
    const weekdays = ["mon", "tue", "wed", "thu", "fri"] as const;
    /** The strength template may only run in this window, so the week is replanned around it. */
    async function moveSessionsTo(start: string, end: string) {
      await applySeed(ctx.db, ALLOWED_USER_ID, {
        ...config,
        templates: config.templates.map((t) => ({
          ...t,
          windows: [{ start, end, days: [...weekdays] }],
        })),
      });
      await replan(MONDAY_EARLY);
    }
    const circuits = () =>
      managedEvents(ctx)
        .filter((e) => e.summary === "Bodyweight circuit")
        .map((e) => e.start.toISOString());

    it("leaves the started event alone and adds the block at its new time", async () => {
      await planTheWeek();
      await sync(ctx, SUNDAY_NIGHT);
      ctx.google.goDown();
      await moveSessionsTo("17:00", "20:00");
      await sync(ctx, MONDAY_EARLY);

      // 12:30 IST: the old 12:00 slot has started; the new one hasn't.
      ctx.google.restore();
      expect(await sync(ctx, "2026-12-14T07:00:00Z")).toBe("synced");

      expect(circuits()).toEqual([
        "2026-12-14T06:30:00.000Z", // 12:00, as it was
        "2026-12-14T11:30:00.000Z", // 17:00
        "2026-12-18T11:30:00.000Z",
      ]);
    });

    it("removes a copy still ahead when the new time has already passed", async () => {
      await planTheWeek();
      await sync(ctx, SUNDAY_NIGHT);
      ctx.google.goDown();
      await moveSessionsTo("08:00", "10:00");
      await sync(ctx, MONDAY_EARLY);

      // 11:00 IST: the new morning slot has passed, the old 12:00 copy hasn't.
      ctx.google.restore();
      expect(await sync(ctx, "2026-12-14T05:30:00Z")).toBe("synced");

      expect(circuits()).toEqual(["2026-12-18T02:30:00.000Z"]);
      expect(
        (await listCalendarEvents(ctx.db, ALLOWED_USER_ID)).find((e) =>
          e.blockId.startsWith("strength:1@2026-12-14")
        )?.state
      ).toBe("lapsed");
    });
  });

  it("refreshes an expired access token and keeps tokens encrypted at rest", async () => {
    await planTheWeek();
    await sync(ctx, SUNDAY_NIGHT);

    const stored = await rawGoogleConnection(ctx.db, ALLOWED_USER_ID);
    expect(stored?.access_token).toMatch(/^v1:/);
    expect(stored?.refresh_token).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toMatch(/access-\d|refresh-\d/);

    // Hours later the access token has expired.
    ctx.google.expireAccessToken();
    await dropStrength(MONDAY_EARLY);
    expect(await sync(ctx, MONDAY_EARLY)).toBe("synced");

    expect(ctx.google.calls.refresh).toBe(1);
    expect(managedEvents(ctx)).toHaveLength(28);
  });

  it("reports lost access once and offers a reconnect link", async () => {
    await planTheWeek();
    await sync(ctx, SUNDAY_NIGHT);
    ctx.google.revokeAccess();

    await dropStrength(MONDAY_EARLY);
    expect(await sync(ctx, MONDAY_EARLY)).toBe("needs_reconnect");
    expect(await sync(ctx, minutesAfter(MONDAY_EARLY, 15))).toBe(
      "needs_reconnect"
    );

    const lost = ctx.telegram.sent.filter((m) =>
      m.text.startsWith("I've lost access to Google Calendar")
    );
    expect(lost).toHaveLength(1);
    expect(lost[0]!.text).toContain("Send /calendar to reconnect.");
    expect(
      await send(ctx, "/calendar", minutesAfter(MONDAY_EARLY, 20))
    ).toMatch(
      /^I've lost access to Google Calendar\. Open this link to reconnect/
    );
    // Planning doesn't depend on the calendar.
    expect(await send(ctx, "/week", minutesAfter(MONDAY_EARLY, 25))).toMatch(
      /^Your week/
    );
  });

  it("fills a new calendar when he reconnects with another Google account", async () => {
    await planTheWeek();
    await sync(ctx, SUNDAY_NIGHT);

    // Same account: everything is pushed again, nothing is duplicated.
    await connectCalendar(ctx, minutesAfter(SUNDAY_NIGHT, 10));
    expect(managedEvents(ctx)).toHaveLength(30);
    expect(ctx.google.calls.createCalendar).toBe(1);

    // His own account after the test account.
    ctx.google.switchAccount();
    await connectCalendar(ctx, minutesAfter(SUNDAY_NIGHT, 20));

    expect(managedEvents(ctx)).toHaveLength(30);
    expect(ctx.google.calls.createCalendar).toBe(2);
  });

  it("recreates the managed calendar if he deleted it, and fills it again", async () => {
    await planTheWeek();
    await sync(ctx, SUNDAY_NIGHT);
    ctx.google.deleteCalendar(ctx.google.calendarIds()[0]!);

    // Deleting events from a calendar that is gone needs nothing more.
    await dropStrength(MONDAY_EARLY);
    expect(await sync(ctx, MONDAY_EARLY)).toBe("synced");
    expect(ctx.google.calendarIds()).toEqual([]);

    // The next event to add finds it gone: a new one gets every future event.
    await applySeed(ctx.db, ALLOWED_USER_ID, config);
    await replan(minutesAfter(MONDAY_EARLY, 15));
    expect(await sync(ctx, minutesAfter(MONDAY_EARLY, 15))).toBe("synced");

    expect(managedEvents(ctx)).toHaveLength(30);
    expect(ctx.google.calls.createCalendar).toBe(2);
  });
});
