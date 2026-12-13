// Checks or applies a seed (settings, goals and activity templates).
//
//   npm run seed:check -- path/to/seed.yaml   validates only; needs no database
//   npm run seed:apply -- path/to/seed.yaml   validates, then applies
//
//   npm run seed:apply-if-set                 applies SEED_YAML or SEED_YAML_BASE64,
//                                             or does nothing if neither is set
//
// Pass "-" as the path to read standard input, or no path to read the
// SEED_YAML (raw) or SEED_YAML_BASE64 variable. Applying needs DATABASE_URL
// and TELEGRAM_ALLOWED_USER_ID, which the web service has.
import { z } from "zod";
import {
  applySeed,
  parseSeed,
  type ItemChanges,
  type SeedChanges,
} from "./packages/goals/seed.js";
import { createDb } from "./packages/store/index.js";
import { readSeedSource, seedIsSet } from "./seed-source.js";

const [mode, path] = process.argv.slice(2);
if (mode !== "check" && mode !== "apply" && mode !== "apply-if-set") {
  console.error("Usage: node dist/seed.js <check|apply|apply-if-set> [file|-]");
  process.exit(2);
}
if (mode === "apply-if-set" && !seedIsSet(process.env)) {
  console.log("No SEED_YAML or SEED_YAML_BASE64 set; skipping the seed.");
  process.exit(0);
}

let source: ReturnType<typeof readSeedSource>;
try {
  source = readSeedSource(path, process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}
const parsed = parseSeed(source.text);
if (!parsed.ok) {
  console.error(
    `The seed from ${source.from} is invalid:\n- ${parsed.errors.join("\n- ")}`
  );
  process.exit(1);
}
const { config } = parsed;
console.log(
  `Seed from ${source.from} is valid: ${config.goals.length} goals, ${config.templates.length} activity templates, ${config.settings.meals.length} meals.`
);

if (mode !== "check") {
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
