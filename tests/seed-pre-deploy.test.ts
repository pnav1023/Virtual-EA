import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { ALLOWED_USER_ID, testConfig, useHarness } from "./support/harness.js";

useHarness();

const exampleSeed = readFileSync(
  new URL("../seed/example.yaml", import.meta.url),
  "utf8"
);

/** Runs `seed:apply-if-set` the way the pre-deploy step does, from source. */
async function applyIfSet(seedEnv: Record<string, string>) {
  const { stdout } = await promisify(execFile)(
    "npx",
    ["tsx", "src/seed.ts", "apply-if-set"],
    {
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: testConfig.databaseUrl,
        TELEGRAM_ALLOWED_USER_ID: String(ALLOWED_USER_ID),
        ...seedEnv,
      },
    }
  );
  return stdout;
}

describe("applying the seed before a deploy", () => {
  it("skips when no seed is set", async () => {
    expect(await applyIfSet({ SEED_YAML: "" })).toMatch(
      /No SEED_YAML or SEED_YAML_BASE64 set; skipping the seed/
    );
  });

  it("applies SEED_YAML, then changes nothing on the next deploy", async () => {
    expect(await applyIfSet({ SEED_YAML: exampleSeed })).toMatch(
      /Applied:\n- settings created/
    );
    expect(await applyIfSet({ SEED_YAML: exampleSeed })).toMatch(
      /Nothing changed\./
    );
  });

  it("fails the deploy on an invalid seed", async () => {
    await expect(
      applyIfSet({ SEED_YAML: "settings: {}\n" })
    ).rejects.toMatchObject({ code: 1 });
  });
});
