import { parseDocument } from "yaml";
import type { z } from "zod";
import { KEY_PATTERN, seedSchema } from "./seed-schema.js";
import type { GoalConfig } from "./types.js";

export type SeedParseResult =
  { ok: true; config: GoalConfig } | { ok: false; errors: string[] };

/**
 * Parses and validates a seed file. Every problem is reported at once, each as
 * "<where>: <what>", naming goals, templates and meals by their keys.
 */
export function parseSeed(text: string): SeedParseResult {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    return {
      ok: false,
      errors: doc.errors.map(
        (e) => `YAML: ${(e.message.split("\n")[0] ?? "").replace(/:$/, "")}`
      ),
    };
  }
  if (doc.contents === null) {
    return { ok: false, errors: ["The seed file is empty."] };
  }

  const raw: unknown = doc.toJS();
  const parsed = seedSchema.safeParse(raw, { error: describeIssue });
  if (parsed.success) return { ok: true, config: parsed.data };
  const errors = parsed.error.issues.map(
    (issue) => `${describePath(issue.path, raw)}: ${issue.message}`
  );
  return { ok: false, errors: [...new Set(errors)] };
}

// Only used where the schema doesn't give its own message.
function describeIssue(issue: z.core.$ZodRawIssue): string | undefined {
  switch (issue.code) {
    case "invalid_type":
      if (issue.input === undefined) return "required";
      return `must be ${TYPE_NAMES[issue.expected] ?? issue.expected}`;
    case "unrecognized_keys": {
      const keys = issue.keys.map((k) => `"${k}"`).join(", ");
      return `unknown field${issue.keys.length > 1 ? "s" : ""} ${keys}`;
    }
    case "invalid_value":
      return `must be one of ${issue.values.map(String).join(", ")}`;
    default:
      return undefined;
  }
}

const TYPE_NAMES: Record<string, string> = {
  string: "text",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "a mapping of fields",
};

/** `["goals", 1, "target"]` becomes `goals.zone-two.target` when item 1 has a valid key. */
function describePath(path: PropertyKey[], raw: unknown): string {
  if (path.length === 0) return "seed";
  let out = "";
  let node: unknown = raw;
  for (const segment of path) {
    const child = (node as Record<PropertyKey, unknown> | undefined)?.[segment];
    if (typeof segment === "number") {
      const itemKey = (child as { key?: unknown } | undefined)?.key;
      out +=
        typeof itemKey === "string" && KEY_PATTERN.test(itemKey)
          ? `.${itemKey}`
          : `[${segment}]`;
    } else {
      out += out === "" ? String(segment) : `.${String(segment)}`;
    }
    node = child;
  }
  return out;
}
