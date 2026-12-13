import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applySeed, parseSeed } from "../src/packages/goals/seed.js";
import { runNightlyPing } from "../src/packages/jobs/index.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import { ALLOWED_USER_ID, testConfig, useHarness } from "./support/harness.js";

const ctx = useHarness();

// testConfig: America/New_York, ping at 21:00.
function run(nowIso: string) {
  return runNightlyPing(
    {
      db: ctx.db,
      telegram: ctx.telegram,
      telegramUserId: testConfig.telegramAllowedUserId,
      timezone: testConfig.timezone,
      pingTime: testConfig.nightlyPingTime,
    },
    new Date(nowIso)
  );
}

describe("nightly ping", () => {
  it("sends the ping once the configured local time has passed", async () => {
    // 21:05 EST on Dec 13.
    await run("2026-12-14T02:05:00Z");

    expect(ctx.telegram.sent).toEqual([
      {
        chatId: ALLOWED_USER_ID,
        text: "Nightly ping: the assistant is running.",
      },
    ]);
  });

  it("does nothing before the configured local time", async () => {
    // 20:55 EST on Dec 13, although it is already Dec 14 in UTC.
    await run("2026-12-14T01:55:00Z");

    expect(ctx.telegram.sent).toEqual([]);
  });

  it("sends at most one ping per local day", async () => {
    await run("2026-12-14T02:05:00Z");
    await run("2026-12-14T02:20:00Z");
    await run("2026-12-14T04:50:00Z"); // 23:50 EST, same local day

    expect(ctx.telegram.sent).toHaveLength(1);
  });

  it("sends again the next local evening", async () => {
    await run("2026-12-14T02:05:00Z");
    await run("2026-12-15T02:05:00Z");

    expect(ctx.telegram.sent).toHaveLength(2);
  });

  it("follows local time across daylight saving", async () => {
    // 21:05 EDT on Jul 13 is 01:05 UTC; 20:05 EDT is before the ping.
    await run("2026-07-14T00:05:00Z");
    expect(ctx.telegram.sent).toEqual([]);

    await run("2026-07-14T01:05:00Z");
    expect(ctx.telegram.sent).toHaveLength(1);
  });

  it("records the ping in the audit trail", async () => {
    await run("2026-12-14T02:05:00Z");

    expect(await listAuditEvents(ctx.db, ALLOWED_USER_ID)).toEqual([
      {
        actor: "system",
        action: "message_sent",
        details: { kind: "nightly_ping", localDate: "2026-12-13" },
      },
    ]);
  });

  it("uses the timezone and review time from applied settings", async () => {
    const seed = parseSeed(
      readFileSync(new URL("../seed/example.yaml", import.meta.url), "utf8")
    );
    if (!seed.ok) throw new Error(seed.errors.join("\n"));
    const { settings } = seed.config;
    await applySeed(ctx.db, ALLOWED_USER_ID, {
      ...seed.config,
      settings: {
        ...settings,
        timezone: "America/Chicago",
        reviewTime: "22:00",
      },
    });

    // 21:05 CST: past the environment's 21:00, before the stored 22:00.
    await run("2026-12-14T03:05:00Z");
    expect(ctx.telegram.sent).toEqual([]);

    await run("2026-12-14T04:05:00Z");
    expect(ctx.telegram.sent).toHaveLength(1);
  });

  it("tries again on the next run if sending fails", async () => {
    ctx.telegram.failNextSend();
    await expect(run("2026-12-14T02:05:00Z")).rejects.toThrow();

    await run("2026-12-14T02:20:00Z");

    expect(ctx.telegram.sent).toHaveLength(1);
  });
});
