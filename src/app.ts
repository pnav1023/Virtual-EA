import { createHash, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import {
  completeCalendarConnect,
  runCalendarSync,
  type CalendarConnectOutcome,
  type CalendarSetup,
} from "./packages/calendar/index.js";
import { handleTelegramUpdate } from "./packages/intake/index.js";
import type { TelegramClient } from "./packages/messaging/index.js";
import { isHealthy, type Db } from "./packages/store/index.js";

export type AppDeps = {
  db: Db;
  telegram: TelegramClient;
  config: Config;
  calendar?: CalendarSetup;
  /** Runs work that outlives the request. Tests pass one they can await. */
  background?: (name: string, task: () => Promise<unknown>) => void;
  logger?: FastifyServerOptions["logger"];
  now?: () => Date;
};

const SECRET_HEADER = "x-telegram-bot-api-secret-token";

export function buildApp({
  db,
  telegram,
  config,
  calendar = { ready: false, missing: [] },
  background,
  logger = true,
  now = () => new Date(),
}: AppDeps) {
  const app = Fastify({
    // Query strings stay out of the logs: OAuth callbacks carry a code.
    logger:
      logger === true
        ? {
            serializers: {
              req: (req) => ({
                method: req.method,
                url: req.url.split("?")[0],
              }),
            },
          }
        : logger,
  });
  const runInBackground =
    background ??
    ((name: string, task: () => Promise<unknown>) => {
      task().then(
        (result) => app.log.info({ result }, `${name} finished`),
        (error: Error) =>
          app.log.error({ err: error.message }, `${name} failed`)
      );
    });

  // Error text can include database details, so callers only see a status.
  app.setErrorHandler((error, req, reply) => {
    req.log.error({ err: error }, "request failed");
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status >= 400 ? status : 500).send({ ok: false });
  });

  app.get("/health", async (_req, reply) => {
    const dbOk = await isHealthy(db);
    return reply
      .code(dbOk ? 200 : 503)
      .send({ status: dbOk ? "ok" : "unavailable" });
  });

  app.post(
    "/telegram/webhook",
    {
      // onRequest runs before the body is read, so unauthenticated callers
      // can't make the server parse anything.
      onRequest: async (req, reply) => {
        const header = req.headers[SECRET_HEADER];
        if (!secretMatches(header, config.telegramWebhookSecret)) {
          return reply.code(401).send({ ok: false });
        }
      },
    },
    async (req, reply) => {
      const outcome = await handleTelegramUpdate(
        {
          db,
          telegram,
          allowedUserId: config.telegramAllowedUserId,
          calendar,
          now,
        },
        req.body
      );
      req.log.info({ outcome }, "telegram update handled");
      return reply.code(200).send({ ok: true });
    }
  );

  // Google sends the browser here after he allows access. The one-time state
  // in the link is what ties the consent to him.
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/google/callback",
    async (req, reply) => {
      if (!calendar.ready) return reply.code(404).send({ ok: false });
      const deps = {
        db,
        google: calendar.google,
        cipher: calendar.cipher,
        telegram,
        telegramUserId: config.telegramAllowedUserId,
      };
      const { code, state, error } = req.query;
      const outcome = await completeCalendarConnect(
        deps,
        { code, state, error },
        now()
      );
      req.log.info({ outcome }, "google calendar connect finished");
      if (outcome === "connected") {
        // The first publish can take a while; he shouldn't wait for it here.
        runInBackground("calendar sync", () => runCalendarSync(deps, now()));
      }
      return reply
        .code(outcome === "connected" ? 200 : 400)
        .type("text/plain; charset=utf-8")
        .send(CONNECT_PAGES[outcome]);
    }
  );

  return app;
}

const CONNECT_PAGES: Record<CalendarConnectOutcome, string> = {
  connected:
    "Google Calendar is connected. Your plan will appear on the Virtual EA calendar shortly. You can close this tab.",
  invalid_state:
    "This link has expired or was already used. Send /calendar to the bot for a new one.",
  denied:
    "Google Calendar access wasn't granted. Send /calendar to the bot to try again.",
  code_rejected:
    "Google didn't accept the sign-in. Send /calendar to the bot for a new link.",
  missing_scope:
    "The assistant needs permission to manage the calendars it creates. Send /calendar to the bot and leave that box ticked.",
};

function secretMatches(
  received: string | string[] | undefined,
  expected: string
): boolean {
  if (typeof received !== "string") return false;
  // Hashing first gives equal-length buffers, so the comparison is constant-time.
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(received), digest(expected));
}
