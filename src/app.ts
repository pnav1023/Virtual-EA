import { createHash, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import { handleTelegramUpdate } from "./packages/intake/index.js";
import type { TelegramClient } from "./packages/messaging/index.js";
import { isHealthy, type Db } from "./packages/store/index.js";
import {
  completeWhoopConnect,
  type ConnectOutcome,
  type WhoopClient,
} from "./packages/whoop/index.js";

export type AppDeps = {
  db: Db;
  telegram: TelegramClient;
  config: Config;
  /** Null when the WHOOP variables aren't set. */
  whoop?: WhoopClient | null;
  logger?: FastifyServerOptions["logger"];
  now?: () => Date;
};

const SECRET_HEADER = "x-telegram-bot-api-secret-token";

export function buildApp({
  db,
  telegram,
  config,
  whoop = null,
  logger = true,
  now = () => new Date(),
}: AppDeps) {
  const app = Fastify({
    // Query strings stay out of the logs: the WHOOP callback's carries a code.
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
          whoop: config.whoop,
          now,
        },
        req.body
      );
      req.log.info({ outcome }, "telegram update handled");
      return reply.code(200).send({ ok: true });
    }
  );

  // WHOOP sends the browser here after he allows access. The one-time state
  // in the link is what ties the consent to him.
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/whoop/callback",
    async (req, reply) => {
      if (!whoop) return reply.code(404).send({ ok: false });
      const { code, state, error } = req.query;
      const outcome = await completeWhoopConnect(
        {
          db,
          whoop,
          telegram,
          telegramUserId: config.telegramAllowedUserId,
        },
        { code, state, error },
        now()
      );
      req.log.info({ outcome }, "whoop connect finished");
      return reply
        .code(outcome === "connected" ? 200 : 400)
        .type("text/plain; charset=utf-8")
        .send(CONNECT_PAGES[outcome]);
    }
  );

  return app;
}

const CONNECT_PAGES: Record<ConnectOutcome, string> = {
  connected: "WHOOP is connected. You can close this tab.",
  invalid_state:
    "This link has expired or was already used. Send /whoop to the bot for a new one.",
  denied: "WHOOP access wasn't granted. Send /whoop to the bot to try again.",
  code_rejected:
    "WHOOP didn't accept the sign-in. Send /whoop to the bot for a new link.",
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
