import { z } from "zod";

const jobEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  TELEGRAM_ALLOWED_USER_ID: z.coerce.number().int().positive(),
  USER_TIMEZONE: z
    .string()
    .default("America/New_York")
    .refine(isValidTimeZone, { message: "must be an IANA time zone" }),
  NIGHTLY_PING_TIME: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "must be HH:MM (24h)" })
    .default("21:00"),
});

const webEnvSchema = jobEnvSchema.extend({
  PORT: z.coerce.number().int().default(3000),
  // Telegram only accepts 1-256 characters from A-Z, a-z, 0-9, _ and -.
  TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/, {
    message: "must be 1-256 characters of A-Z, a-z, 0-9, _ or -",
  }),
});

/** Settings for scheduled jobs, which never receive webhooks. */
export type JobConfig = {
  databaseUrl: string;
  telegramBotToken: string;
  telegramAllowedUserId: number;
  timezone: string;
  nightlyPingTime: string;
};

export type Config = JobConfig & {
  port: number;
  telegramWebhookSecret: string;
};

export function loadJobConfig(env: NodeJS.ProcessEnv = process.env): JobConfig {
  return toJobConfig(parseEnv(jobEnvSchema, env));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = parseEnv(webEnvSchema, env);
  return {
    ...toJobConfig(e),
    port: e.PORT,
    telegramWebhookSecret: e.TELEGRAM_WEBHOOK_SECRET,
  };
}

function toJobConfig(e: z.infer<typeof jobEnvSchema>): JobConfig {
  return {
    databaseUrl: e.DATABASE_URL,
    telegramBotToken: e.TELEGRAM_BOT_TOKEN,
    telegramAllowedUserId: e.TELEGRAM_ALLOWED_USER_ID,
    timezone: e.USER_TIMEZONE,
    nightlyPingTime: e.NIGHTLY_PING_TIME,
  };
}

function parseEnv<S extends z.ZodType>(
  schema: S,
  env: NodeJS.ProcessEnv
): z.infer<S> {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Report variable names only, never values: several of them are secrets.
    const problems = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  return parsed.data;
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
