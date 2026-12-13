import {
  appendConfigVersion,
  loadConfigItems,
  type ConfigKind,
} from "../../store/config.js";
import {
  appendAudit,
  ensureUser,
  inTransaction,
  type Db,
} from "../../store/index.js";
import { SETTINGS_KEY } from "./current-config.js";
import type { GoalConfig } from "./types.js";

export type ItemChanges = {
  created: string[];
  updated: string[];
  archived: string[];
};

export type SeedChanges = {
  settings: "created" | "updated" | "unchanged";
  goals: ItemChanges;
  templates: ItemChanges;
};

/**
 * Makes the stored configuration match the seed, which describes all of it.
 * Anything that differs gets a new version; goals and templates missing from
 * the seed are archived, never deleted. Applying the same seed twice changes
 * nothing.
 */
export async function applySeed(
  db: Db,
  telegramUserId: number,
  config: GoalConfig
): Promise<SeedChanges> {
  return inTransaction(db, async (tx) => {
    const userId = await ensureUser(tx, telegramUserId);
    const current = await loadConfigItems(tx, userId);

    const append = (
      kind: ConfigKind,
      key: string,
      body: object,
      archived: boolean
    ) =>
      appendConfigVersion(tx, {
        userId,
        kind,
        key,
        body: body as Record<string, unknown>,
        archived,
        actor: "user_via_seed",
      });

    async function sync(kind: ConfigKind, key: string, body: object) {
      const stored = current.find((i) => i.kind === kind && i.key === key);
      const live = stored && !stored.archived ? stored : undefined;
      if (live && canonicalJson(live.body) === canonicalJson(body)) return null;
      await append(kind, key, body, false);
      return live ? "updated" : "created";
    }

    async function syncAll(
      kind: "goal" | "template",
      items: { key: string }[]
    ): Promise<ItemChanges> {
      const changes: ItemChanges = { created: [], updated: [], archived: [] };
      for (const item of items) {
        const result = await sync(kind, item.key, item);
        if (result) changes[result].push(item.key);
      }
      const keys = new Set(items.map((i) => i.key));
      for (const stored of current) {
        if (stored.kind === kind && !stored.archived && !keys.has(stored.key)) {
          await append(kind, stored.key, stored.body, true);
          changes.archived.push(stored.key);
        }
      }
      return changes;
    }

    const changes: SeedChanges = {
      settings:
        (await sync("settings", SETTINGS_KEY, config.settings)) ?? "unchanged",
      goals: await syncAll("goal", config.goals),
      templates: await syncAll("template", config.templates),
    };
    if (hasChanges(changes)) {
      await appendAudit(tx, {
        userId,
        actor: "user_via_seed",
        action: "config_applied",
        details: changes,
      });
    }
    return changes;
  });
}

function hasChanges(c: SeedChanges): boolean {
  return (
    c.settings !== "unchanged" ||
    [c.goals, c.templates].some(
      (i) => i.created.length + i.updated.length + i.archived.length > 0
    )
  );
}

/** JSON with object keys sorted, so equal values compare equal however Postgres ordered them. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => a.localeCompare(b))
        )
      : v
  );
}
