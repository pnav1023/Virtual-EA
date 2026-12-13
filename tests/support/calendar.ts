import { expect } from "vitest";
import { runCalendarSync } from "../../src/packages/calendar/index.js";
import { FAKE_AUTHORIZE_URL } from "../../src/packages/calendar/fake.js";
import {
  ALLOWED_USER_ID,
  WEBHOOK_SECRET,
  testCipher,
  textUpdate,
  type useHarness,
} from "./harness.js";

type Ctx = ReturnType<typeof useHarness>;

let nextUpdateId = 5000;

/** Sends a message to the bot at `nowIso` and returns its reply. */
export async function send(
  ctx: Ctx,
  text: string,
  nowIso: string
): Promise<string> {
  ctx.now = new Date(nowIso);
  const res = await ctx.app.inject({
    method: "POST",
    url: "/telegram/webhook",
    headers: { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
    payload: textUpdate({ updateId: nextUpdateId++, text }),
  });
  expect(res.statusCode).toBe(200);
  return ctx.telegram.sent.at(-1)!.text;
}

/** The consent state in the link of a /calendar reply. */
export function stateFrom(reply: string): string {
  const link = reply.split("\n").find((l) => l.startsWith(FAKE_AUTHORIZE_URL));
  expect(link).toBeDefined();
  return new URL(link!).searchParams.get("state")!;
}

export async function callback(
  ctx: Ctx,
  query: Record<string, string>,
  nowIso: string
) {
  ctx.now = new Date(nowIso);
  return ctx.app.inject({
    method: "GET",
    url: `/google/callback?${new URLSearchParams(query).toString()}`,
  });
}

/** Connects the fake Google account the way he would: /calendar, then consent. */
export async function connectCalendar(ctx: Ctx, nowIso: string) {
  const state = stateFrom(await send(ctx, "/calendar", nowIso));
  ctx.google.allowCode("good-code");
  const res = await callback(ctx, { code: "good-code", state }, nowIso);
  expect(res.statusCode).toBe(200);
  await Promise.all(ctx.background);
}

export function sync(ctx: Ctx, nowIso: string) {
  return runCalendarSync(
    {
      db: ctx.db,
      google: ctx.google,
      cipher: testCipher,
      telegram: ctx.telegram,
      telegramUserId: ALLOWED_USER_ID,
    },
    new Date(nowIso)
  );
}

/** The only managed calendar's visible events. */
export function managedEvents(ctx: Ctx) {
  const ids = ctx.google.calendarIds();
  expect(ids).toHaveLength(1);
  return ctx.google.visibleEvents(ids[0]!);
}
