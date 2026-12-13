import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import { ALLOWED_USER_ID, testConfig, useHarness } from "./support/harness.js";
import { openCallback, send } from "./support/whoop.js";

const ctx = useHarness();
const NOW = "2026-12-14T13:00:00Z";

async function linkState(): Promise<{ link: URL; state: string }> {
  const reply = await send(ctx, "/whoop", NOW);
  const link = new URL(reply.split("\n").at(-1) ?? "");
  return { link, state: link.searchParams.get("state") ?? "" };
}

describe("connecting WHOOP", () => {
  it("/whoop replies with a one-time consent link that asks for offline access", async () => {
    const { link, state } = await linkState();

    expect(link.origin + link.pathname).toBe(
      "https://api.prod.whoop.com/oauth/oauth2/auth"
    );
    expect(Object.fromEntries(link.searchParams)).toEqual({
      client_id: "test-client-id",
      redirect_uri: "https://ea.example.test/whoop/callback",
      response_type: "code",
      scope: "offline read:cycles read:recovery read:workout read:sleep",
      state,
    });
    expect(state).toMatch(/^[A-Za-z0-9]{8}$/);
  });

  it("stores the connection and tells him on Telegram once he allows access", async () => {
    const { state } = await linkState();

    const res = await openCallback(ctx, { code: "good-code", state });

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("WHOOP is connected. You can close this tab.");
    expect(ctx.telegram.sent.at(-1)?.text).toMatch(/^WHOOP is connected\./);
    const audit = await listAuditEvents(ctx.db, ALLOWED_USER_ID);
    expect(audit).toContainEqual({
      actor: "user_via_telegram",
      action: "whoop_connected",
      details: {
        scope: "offline read:cycles read:recovery read:workout read:sleep",
      },
    });
  });

  it("accepts each link once", async () => {
    const { state } = await linkState();
    await openCallback(ctx, { code: "good-code", state });

    const again = await openCallback(ctx, { code: "good-code", state });

    expect(again.statusCode).toBe(400);
    expect(again.body).toMatch(/expired or was already used/);
    expect(ctx.whoop.calls.exchange).toBe(1);
  });

  it("rejects a callback it didn't start without calling WHOOP", async () => {
    const res = await openCallback(ctx, {
      code: "good-code",
      state: "AbCd1234",
    });

    expect(res.statusCode).toBe(400);
    expect(ctx.whoop.calls.exchange).toBe(0);
  });

  it("rejects a link older than 15 minutes", async () => {
    const { state } = await linkState();
    ctx.now = new Date("2026-12-14T13:16:00Z");

    const res = await openCallback(ctx, { code: "good-code", state });

    expect(res.statusCode).toBe(400);
    expect(ctx.whoop.calls.exchange).toBe(0);
  });

  it("says so when he declines", async () => {
    const { state } = await linkState();

    const res = await openCallback(ctx, { error: "access_denied", state });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/wasn't granted/);
  });

  it("names the missing variables when WHOOP isn't set up", async () => {
    ctx.app = buildApp({
      db: ctx.db,
      telegram: ctx.telegram,
      config: {
        ...testConfig,
        whoop: { app: null, missing: ["WHOOP_CLIENT_SECRET"] },
      },
      logger: false,
      now: () => ctx.now,
    });

    expect(await send(ctx, "/whoop", NOW)).toBe(
      'WHOOP isn\'t set up yet. Missing: WHOOP_CLIENT_SECRET. See "Connect WHOOP" in the README.'
    );
    const res = await openCallback(ctx, { code: "good-code", state: "x" });
    expect(res.statusCode).toBe(404);
  });
});
