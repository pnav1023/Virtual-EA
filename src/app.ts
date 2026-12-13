import { createHash, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import { handleTelegramUpdate } from "./packages/intake/index.js";
import type { TelegramClient } from "./packages/messaging/index.js";
import { isHealthy, type Db } from "./packages/store/index.js";

export type AppDeps = {
  db: Db;
  telegram: TelegramClient;
  config: Config;
  logger?: FastifyServerOptions["logger"];
  now?: () => Date;
};

const SECRET_HEADER = "x-telegram-bot-api-secret-token";

export function buildApp({
  db,
  telegram,
  config,
  logger = true,
  now = () => new Date(),
}: AppDeps) {
  const app = Fastify({ logger });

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
        { db, telegram, allowedUserId: config.telegramAllowedUserId, now },
        req.body
      );
      req.log.info({ outcome }, "telegram update handled");
      return reply.code(200).send({ ok: true });
    }
  );

  return app;
}

function secretMatches(
  received: string | string[] | undefined,
  expected: string
): boolean {
  if (typeof received !== "string") return false;
  // Hashing first gives equal-length buffers, so the comparison is constant-time.
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(received), digest(expected));
}
