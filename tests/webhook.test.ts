import { describe, expect, it } from "vitest";
import {
  listAuditEvents,
  listMessages,
} from "../src/packages/store/testing.js";
import {
  ALLOWED_USER_ID,
  STRANGER_USER_ID,
  WEBHOOK_SECRET,
  textUpdate,
  useHarness,
} from "./support/harness.js";

const ctx = useHarness();

function postUpdate(
  body: unknown,
  { secret }: { secret?: string | null } = {}
) {
  const header = secret === undefined ? WEBHOOK_SECRET : secret;
  return ctx.app.inject({
    method: "POST",
    url: "/telegram/webhook",
    headers:
      header === null ? {} : { "x-telegram-bot-api-secret-token": header },
    payload: body as object,
  });
}

describe("Telegram webhook", () => {
  it("echoes a text message from the allowlisted user", async () => {
    const res = await postUpdate(textUpdate({ updateId: 1, text: "hello" }));

    expect(res.statusCode).toBe(200);
    expect(ctx.telegram.sent).toEqual([
      { chatId: ALLOWED_USER_ID, text: "Echo: hello" },
    ]);
  });

  it.each([
    ["a wrong secret", "not-the-secret"],
    ["a missing secret", null],
  ])("rejects %s with 401 and sends nothing", async (_label, secret) => {
    const res = await postUpdate(textUpdate({ updateId: 2, text: "hello" }), {
      secret,
    });

    expect(res.statusCode).toBe(401);
    expect(ctx.telegram.sent).toEqual([]);
  });

  it("processes a redelivered update_id once", async () => {
    const update = textUpdate({ updateId: 3, text: "only once" });

    const first = await postUpdate(update);
    const second = await postUpdate(update);

    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(ctx.telegram.sent).toEqual([
      { chatId: ALLOWED_USER_ID, text: "Echo: only once" },
    ]);
  });

  it("processes concurrent deliveries of one update_id once", async () => {
    const update = textUpdate({ updateId: 4, text: "race" });

    await Promise.all([postUpdate(update), postUpdate(update)]);

    expect(ctx.telegram.sent).toHaveLength(1);
  });

  it("ignores a stranger without replying or storing anything", async () => {
    const res = await postUpdate(
      textUpdate({ updateId: 5, fromId: STRANGER_USER_ID, text: "hi bot" })
    );

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(ctx.telegram.sent).toEqual([]);
    expect(await listMessages(ctx.db, STRANGER_USER_ID)).toEqual([]);
  });

  it("ignores the allowlisted user writing in a group chat", async () => {
    await postUpdate(
      textUpdate({ updateId: 6, text: "hello group", chatType: "group" })
    );

    expect(ctx.telegram.sent).toEqual([]);
  });

  it("stores the conversation with an audit trail", async () => {
    await postUpdate(textUpdate({ updateId: 7, text: "remember me" }));

    expect(await listMessages(ctx.db, ALLOWED_USER_ID)).toEqual([
      { direction: "inbound", text: "remember me", telegramUpdateId: 7 },
      { direction: "outbound", text: "Echo: remember me", telegramUpdateId: 7 },
    ]);
    expect(await listAuditEvents(ctx.db, ALLOWED_USER_ID)).toEqual([
      {
        actor: "user_via_telegram",
        action: "message_received",
        details: { updateId: 7 },
      },
      {
        actor: "assistant",
        action: "message_sent",
        details: { updateId: 7, kind: "echo" },
      },
    ]);
  });

  it("asks Telegram to retry when the reply fails, then replies once", async () => {
    const update = textUpdate({ updateId: 8, text: "flaky" });
    ctx.telegram.failNextSend();

    const failed = await postUpdate(update);
    const retried = await postUpdate(update);

    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toEqual({ ok: false });
    expect(retried.statusCode).toBe(200);
    expect(ctx.telegram.sent).toEqual([
      { chatId: ALLOWED_USER_ID, text: "Echo: flaky" },
    ]);
  });

  it("answers a non-text message with what it can read", async () => {
    await postUpdate(textUpdate({ updateId: 9 }));

    expect(ctx.telegram.sent).toEqual([
      {
        chatId: ALLOWED_USER_ID,
        text: "I can only read text messages for now.",
      },
    ]);
  });

  it("acknowledges update types it doesn't handle", async () => {
    const res = await postUpdate({ update_id: 10, edited_message: {} });

    expect(res.statusCode).toBe(200);
    expect(ctx.telegram.sent).toEqual([]);
  });
});

describe("health endpoint", () => {
  it("reports ok when the database is reachable", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/health" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });
});
