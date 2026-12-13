import { describe, expect, it } from "vitest";
import type { GoalConfig } from "../src/packages/goals/index.js";
import { applySeed } from "../src/packages/goals/seed.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import { ALLOWED_USER_ID, useHarness } from "./support/harness.js";
import {
  connectWhoop,
  mondayCycle,
  mondayRun,
  recovery,
  send,
  sundayCycle,
  sync,
} from "./support/whoop.js";

const ctx = useHarness();

// 08:05 in New York on Monday Dec 14, after WHOOP scored his sleep.
const MORNING = "2026-12-14T13:05:00Z";

async function connectedWithMorningData() {
  await connectWhoop(ctx, "2026-12-14T13:00:00Z");
  ctx.whoop.cycles.push(sundayCycle, mondayCycle);
  ctx.whoop.recoveries.push(recovery("1001", 50), recovery("1002", 62));
  ctx.whoop.workouts.push(mondayRun);
}

async function audit(action: string) {
  return (await listAuditEvents(ctx.db, ALLOWED_USER_ID)).filter(
    (e) => e.action === action
  );
}

describe("WHOOP sync", () => {
  it("does nothing until WHOOP is connected", async () => {
    expect(await sync(ctx, MORNING)).toBe("not_connected");
    expect(ctx.whoop.calls.api).toBe(0);
  });

  it("reads WHOOP at most once per half hour", async () => {
    await connectedWithMorningData();

    expect(await sync(ctx, "2026-12-14T13:05:00Z")).toBe("synced");
    const calls = ctx.whoop.calls.api;
    expect(await sync(ctx, "2026-12-14T13:20:00Z")).toBe("not_due");
    expect(ctx.whoop.calls.api).toBe(calls);
    expect(await sync(ctx, "2026-12-14T13:35:00Z")).toBe("synced");
  });

  it("stores each workout once, keyed by its WHOOP ID", async () => {
    await connectedWithMorningData();

    await sync(ctx, "2026-12-14T13:05:00Z");
    await sync(ctx, "2026-12-14T13:35:00Z");

    expect(await send(ctx, "/strain")).toContain(
      "Workouts: Running 07:10–07:50, strain 7.2"
    );
    expect(await audit("whoop_synced")).toEqual([
      {
        actor: "system",
        action: "whoop_synced",
        details: { cycles: 2, workouts: 1 },
      },
    ]);
  });
});

describe("daily strain goal", () => {
  it("asks once for the WHOOP app's target after recovery is scored", async () => {
    await connectWhoop(ctx, "2026-12-14T11:00:00Z");
    ctx.whoop.cycles.push(sundayCycle, mondayCycle);
    // 06:05: sleep not processed yet.
    await sync(ctx, "2026-12-14T11:05:00Z");
    const sentBefore = ctx.telegram.sent.length;

    ctx.whoop.recoveries.push(recovery("1002", 62));
    await sync(ctx, "2026-12-14T13:05:00Z");
    await sync(ctx, "2026-12-14T13:35:00Z");

    expect(ctx.telegram.sent.slice(sentBefore).map((m) => m.text)).toEqual([
      [
        "WHOOP has scored your recovery: 62%.",
        "",
        "What strain target does the WHOOP app show for today? Reply with the number, like 12.4.",
        "",
        "Until you do, I'll use an estimated target of 12.8. WHOOP strain: 4.0 so far, 9.6 needed (75% of an estimated target of 12.8, from 62% recovery).",
      ].join("\n"),
    ]);
  });

  it("takes his reply as today's target", async () => {
    await connectedWithMorningData();
    await sync(ctx, MORNING);

    expect(await send(ctx, "12.4", "2026-12-14T13:10:00Z")).toBe(
      "Today's strain target is 12.4, so the goal is 9.3 (75%). You're at 4.0, 5.3 to go."
    );
    expect(await send(ctx, "/strain")).toMatch(
      /^WHOOP strain: 4\.0 so far, 9\.3 needed \(75% of today's target 12\.4 from the WHOOP app\)\. Updated 08:05\./
    );
    expect(await audit("strain_target_set")).toEqual([
      {
        actor: "user_via_telegram",
        action: "strain_target_set",
        details: { date: "2026-12-14", cycleId: "1002", target: 12.4 },
      },
    ]);
  });

  it("uses an estimate from recovery, labelled as such, until he answers", async () => {
    await connectedWithMorningData();
    await sync(ctx, MORNING);

    expect(await send(ctx, "/strain", "2026-12-14T15:00:00Z")).toBe(
      [
        "WHOOP strain: 4.0 so far, 9.6 needed (75% of an estimated target of 12.8, from 62% recovery). Updated 08:05.",
        "Workouts: Running 07:10–07:50, strain 7.2",
        "Sunday: strain 11.0 of 8.7 needed (estimated target 11.5), goal met.",
      ].join("\n")
    );
  });

  it("lets /strain set or change the target", async () => {
    await connectedWithMorningData();
    await sync(ctx, MORNING);
    await send(ctx, "12.4");

    expect(await send(ctx, "/strain 14")).toBe(
      "Today's strain target is 14.0, so the goal is 10.5 (75%). You're at 4.0, 6.5 to go."
    );
    expect(await send(ctx, "/strain lots")).toMatch(/^Send the strain target/);
  });

  it("echoes a number when no question is waiting", async () => {
    await connectedWithMorningData();
    await sync(ctx, MORNING);
    await send(ctx, "12.4");

    expect(await send(ctx, "13")).toBe("Echo: 13");
  });

  it("evaluates a finished day once against the target in force", async () => {
    await connectWhoop(ctx, "2026-12-14T11:00:00Z");
    ctx.whoop.cycles.push({ ...mondayCycle });
    ctx.whoop.recoveries.push(recovery("1002", 62));
    await sync(ctx, MORNING);
    await send(ctx, "12.4");

    // Monday ends when he falls asleep at 23:40; WHOOP scores it at 9.1.
    ctx.whoop.cycles[0] = {
      ...mondayCycle,
      end: new Date("2026-12-15T04:40:00Z"),
      strain: 9.1,
    };
    ctx.whoop.cycles.push({
      ...mondayCycle,
      id: "1003",
      start: new Date("2026-12-15T04:40:00Z"),
      strain: 0.4,
    });
    await sync(ctx, "2026-12-15T12:05:00Z");
    await sync(ctx, "2026-12-15T12:35:00Z");

    expect(await audit("strain_goal_evaluated")).toEqual([
      {
        actor: "system",
        action: "strain_goal_evaluated",
        details: {
          date: "2026-12-14",
          cycleId: "1002",
          strain: 9.1,
          target: 12.4,
          targetSource: "whoop_app",
          met: false,
        },
      },
    ]);
    expect(await send(ctx, "/strain")).toContain(
      "Monday: strain 9.1 of 9.3 needed (target 12.4), goal not met."
    );
  });

  it("shows progress in /today before the next action", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, nyConfig);
    await connectedWithMorningData();
    await sync(ctx, MORNING);

    const reply = await send(ctx, "/today", "2026-12-14T13:10:00Z");
    const paragraphs = reply.split("\n\n");

    expect(paragraphs.at(-2)).toMatch(
      /^WHOOP strain: 4\.0 so far, 9\.6 needed/
    );
    expect(paragraphs.at(-1)).toMatch(/^(Now|Next): /);
  });
});

describe("WHOOP tokens", () => {
  it("refreshes once when two runs need a new token at the same time", async () => {
    await connectedWithMorningData();
    expect(ctx.whoop.accessToken).toBe("access-1");

    // Two hours later the hour-long access token has expired.
    const outcomes = await Promise.all([
      sync(ctx, "2026-12-14T15:05:00Z"),
      sync(ctx, "2026-12-14T15:35:00Z"),
    ]);

    expect(outcomes).toEqual(["synced", "synced"]);
    expect(ctx.whoop.calls.refresh).toBe(1);
    expect(ctx.whoop.accessToken).toBe("access-2");
  });

  it("keeps using the rotated refresh token", async () => {
    await connectedWithMorningData();

    expect(await sync(ctx, "2026-12-14T15:05:00Z")).toBe("synced");
    expect(await sync(ctx, "2026-12-14T17:05:00Z")).toBe("synced");

    expect(ctx.whoop.calls.refresh).toBe(2);
    expect(ctx.whoop.accessToken).toBe("access-3");
  });

  it("tells him once when access is lost, and planning carries on", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, nyConfig);
    await connectedWithMorningData();
    ctx.whoop.revoke();

    expect(await sync(ctx, "2026-12-14T15:05:00Z")).toBe("needs_reconnect");
    expect(await sync(ctx, "2026-12-14T15:35:00Z")).toBe("needs_reconnect");

    const lost = ctx.telegram.sent.filter((m) =>
      m.text.startsWith("I've lost access to WHOOP")
    );
    expect(lost).toHaveLength(1);
    const today = await send(ctx, "/today", "2026-12-14T15:40:00Z");
    expect(today).toContain("Today, Monday 14 December");
    expect(today).toContain(
      "WHOOP is disconnected. Send /whoop to connect it again."
    );
  });
});

const nyConfig: GoalConfig = {
  settings: {
    timezone: "America/New_York",
    weekStart: "monday",
    reviewTime: "21:00",
    transitionMinutes: 10,
    sleep: { window: null, durationMinutes: 480, minimumMinutes: 480 },
    meals: [
      {
        key: "lunch",
        label: "Lunch",
        window: null,
        durationMinutes: 45,
        minimumMinutes: 30,
      },
    ],
  },
  goals: [],
  templates: [],
};
