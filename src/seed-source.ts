import { readFileSync } from "node:fs";

/** Whether SEED_YAML or SEED_YAML_BASE64 holds anything. */
export function seedIsSet(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.SEED_YAML?.trim() || env.SEED_YAML_BASE64?.trim());
}

/**
 * The seed text, from a file path ("-" for standard input) if one is given,
 * otherwise from SEED_YAML (raw) or SEED_YAML_BASE64.
 */
export function readSeedSource(
  path: string | undefined,
  env: NodeJS.ProcessEnv,
  readFile: (path: string | 0) => string = (p) => readFileSync(p, "utf8")
): { text: string; from: string } {
  if (path) return { text: readFile(path === "-" ? 0 : path), from: path };

  const raw = env.SEED_YAML?.trim() ? env.SEED_YAML : undefined;
  const base64 = env.SEED_YAML_BASE64?.trim();
  if (raw !== undefined && base64) {
    throw new Error("Set only one of SEED_YAML and SEED_YAML_BASE64.");
  }
  if (raw !== undefined) return { text: raw, from: "SEED_YAML" };
  if (base64) {
    return {
      text: Buffer.from(base64, "base64").toString("utf8"),
      from: "SEED_YAML_BASE64",
    };
  }
  throw new Error(
    "No seed given: pass a file path, or set SEED_YAML or SEED_YAML_BASE64."
  );
}
