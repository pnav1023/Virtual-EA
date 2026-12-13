import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadGoalConfig } from "../src/packages/goals/index.js";
import { applySeed, parseSeed } from "../src/packages/goals/seed.js";
import type { GoalConfig } from "../src/packages/goals/index.js";
import { ensureUser } from "../src/packages/store/index.js";
import { listAuditEvents } from "../src/packages/store/testing.js";
import { ALLOWED_USER_ID, useHarness } from "./support/harness.js";

const ctx = useHarness();

function exampleConfig(): GoalConfig {
  const result = parseSeed(
    readFileSync(new URL("../seed/example.yaml", import.meta.url), "utf8")
  );
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.config;
}

function withGoal(
  config: GoalConfig,
  key: string,
  change: Partial<GoalConfig["goals"][number]>
): GoalConfig {
  return {
    ...config,
    goals: config.goals.map((g) => (g.key === key ? { ...g, ...change } : g)),
  };
}

async function load(asOf?: Date) {
  const userId = await ensureUser(ctx.db, ALLOWED_USER_ID);
  return loadGoalConfig(ctx.db, userId, asOf);
}

describe("applying a seed", () => {
  it("has no configuration before a seed is applied", async () => {
    expect(await load()).toBeNull();
  });

  it("stores the seed as the first version of everything", async () => {
    const config = exampleConfig();

    const changes = await applySeed(ctx.db, ALLOWED_USER_ID, config);

    expect(changes).toEqual({
      settings: "created",
      goals: {
        created: ["sleep", "zone-two", "strength", "steps"],
        updated: [],
        archived: [],
      },
      templates: {
        created: ["brisk-walk", "easy-bike", "gym-strength"],
        updated: [],
        archived: [],
      },
    });
    const current = await load();
    expect(current?.settings).toEqual({ ...config.settings, version: 1 });
    expect(current?.goals).toEqual(
      config.goals.map((g) => ({ ...g, version: 1 }))
    );
    expect(current?.templates).toEqual(
      config.templates.map((t) => ({ ...t, version: 1 }))
    );
  });

  it("creates no versions when the seed hasn't changed", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());

    const changes = await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());

    expect(changes).toEqual({
      settings: "unchanged",
      goals: { created: [], updated: [], archived: [] },
      templates: { created: [], updated: [], archived: [] },
    });
    const current = await load();
    expect(current?.goals.map((g) => g.version)).toEqual([1, 1, 1, 1]);
  });

  it("versions a changed goal and keeps the old target for earlier times", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());
    const beforeChange = new Date();

    const changes = await applySeed(
      ctx.db,
      ALLOWED_USER_ID,
      withGoal(exampleConfig(), "zone-two", { target: 180 })
    );

    expect(changes.goals.updated).toEqual(["zone-two"]);
    const current = await load();
    const earlier = await load(beforeChange);
    const zoneTwo = (c: typeof current) =>
      c?.goals.find((g) => g.key === "zone-two");
    expect(zoneTwo(current)).toMatchObject({ target: 180, version: 2 });
    expect(zoneTwo(earlier)).toMatchObject({ target: 150, version: 1 });
    expect(current?.goals.find((g) => g.key === "sleep")?.version).toBe(1);
  });

  it("versions changed settings", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());
    const config = exampleConfig();

    const changes = await applySeed(ctx.db, ALLOWED_USER_ID, {
      ...config,
      settings: { ...config.settings, reviewTime: "21:30" },
    });

    expect(changes.settings).toBe("updated");
    expect((await load())?.settings).toMatchObject({
      reviewTime: "21:30",
      version: 2,
    });
  });

  it("archives goals and templates left out of the seed, and restores them when they return", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());
    const config = exampleConfig();
    const withoutStrength: GoalConfig = {
      ...config,
      goals: config.goals.filter((g) => g.key !== "strength"),
      templates: config.templates.filter((t) => t.key !== "gym-strength"),
    };

    const archived = await applySeed(ctx.db, ALLOWED_USER_ID, withoutStrength);
    const afterArchive = await load();
    const restored = await applySeed(ctx.db, ALLOWED_USER_ID, config);

    expect(archived.goals.archived).toEqual(["strength"]);
    expect(archived.templates.archived).toEqual(["gym-strength"]);
    expect(afterArchive?.goals.map((g) => g.key)).not.toContain("strength");
    expect(restored.goals.created).toEqual(["strength"]);
    expect(
      (await load())?.goals.find((g) => g.key === "strength")?.version
    ).toBe(3);
  });

  it("records each change in the audit trail", async () => {
    await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());
    await applySeed(ctx.db, ALLOWED_USER_ID, exampleConfig());

    const events = await listAuditEvents(ctx.db, ALLOWED_USER_ID);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: "user_via_seed",
      action: "config_applied",
      details: { settings: "created" },
    });
  });
});
