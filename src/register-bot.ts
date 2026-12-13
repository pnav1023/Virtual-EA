import type { createTelegramAdmin } from "./packages/messaging/admin.js";

export const BOT_COMMANDS = [
  { command: "today", description: "Today's plan, hour by hour" },
  { command: "week", description: "This week's plan, day by day" },
  { command: "strain", description: "WHOOP strain goal and workouts" },
  { command: "whoop", description: "Connect WHOOP" },
  { command: "goals", description: "Your goals and how they're spread" },
  { command: "settings", description: "Timezone, review time, minimums" },
  { command: "help", description: "What the bot understands" },
];

type BotAdmin = Pick<
  ReturnType<typeof createTelegramAdmin>,
  "setWebhook" | "setCommands"
>;

type Logger = {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
};

/**
 * Points Telegram at this service's webhook, with the secret token, and sets
 * the command menu. Telegram treats both calls as replacements, so repeating
 * them with the same values changes nothing. Returns the webhook URL.
 */
export async function registerBot(
  admin: BotAdmin,
  { baseUrl, secret }: { baseUrl: string; secret: string }
): Promise<string> {
  if (!baseUrl.startsWith("https://")) {
    throw new Error(`Telegram needs an https webhook URL, got ${baseUrl}`);
  }
  const url = `${baseUrl.replace(/\/$/, "")}/telegram/webhook`;
  await admin.setWebhook(url, secret);
  await admin.setCommands(BOT_COMMANDS);
  return url;
}

/**
 * Runs `registerBot` when the web service starts. Never throws: a Telegram
 * outage must not stop the service from serving, and
 * `npm run telegram:set-webhook` remains the manual fallback.
 */
export async function registerBotOnStartup(
  admin: BotAdmin,
  { domain, secret }: { domain: string | undefined; secret: string },
  log: Logger
): Promise<"registered" | "skipped" | "failed"> {
  if (!domain) {
    log.info({}, "RAILWAY_PUBLIC_DOMAIN is not set; skipping bot registration");
    return "skipped";
  }
  try {
    const url = await registerBot(admin, {
      baseUrl: `https://${domain}`,
      secret,
    });
    log.info({ url }, "registered the Telegram webhook and command menu");
    return "registered";
  } catch (error) {
    log.warn(
      { err: (error as Error).message },
      "Telegram bot registration failed; run `npm run telegram:set-webhook` in the web service to retry"
    );
    return "failed";
  }
}
