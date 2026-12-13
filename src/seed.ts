// Checks or applies a seed file (settings, goals and activity templates).
//
//   npm run seed:check -- path/to/seed.yaml   validates only; needs no database
//   npm run seed:apply -- path/to/seed.yaml   validates, then applies
//
// Pass "-" as the path to read the seed from standard input. Applying needs
// DATABASE_URL and TELEGRAM_ALLOWED_USER_ID, which the Render services have.
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  applySeed,
  parseSeed,
  type ItemChanges,
  type SeedChanges,
} from "./packages/goals/seed.js";
import { createDb } from "./packages/store/index.js";

const [mode, path] = process.argv.slice(2);
if ((mode !== "check" && mode !== "apply") || !path) {
  console.error("Usage: node dist/seed.js <check|apply> <file|->");
  process.exit(2);
}

const parsed = parseSeed(readFileSync(path === "-" ? 0 : path, "utf8"));
if (!parsed.ok) {
  console.error(`The seed file is invalid:\n- ${parsed.errors.join("\n- ")}`);
  process.exit(1);
}
const { config } = parsed;
console.log(
  `Seed is valid: ${config.goals.length} goals, ${config.templates.length} activity templates, ${config.settings.meals.length} meals.`
);

if (mode === "apply") {
  const env = z
    .object({
      DATABASE_URL: z.string().min(1),
      TELEGRAM_ALLOWED_USER_ID: z.coerce.number().int().positive(),
    })
    .parse(process.env);
  const db = createDb(env.DATABASE_URL);
  try {
    const changes = await applySeed(db, env.TELEGRAM_ALLOWED_USER_ID, config);
    console.log(describeChanges(changes));
  } finally {
    await db.destroy();
  }
}

function describeChanges(changes: SeedChanges): string {
  const lines = [
    ...(changes.settings === "unchanged"
      ? []
      : [`settings ${changes.settings}`]),
    ...describeItems("goals", changes.goals),
    ...describeItems("templates", changes.templates),
  ];
  return lines.length === 0
    ? "Nothing changed."
    : `Applied:\n- ${lines.join("\n- ")}`;
}

function describeItems(name: string, items: ItemChanges): string[] {
  return (["created", "updated", "archived"] as const)
    .filter((kind) => items[kind].length > 0)
    .map((kind) => `${name} ${kind}: ${items[kind].join(", ")}`);
}
