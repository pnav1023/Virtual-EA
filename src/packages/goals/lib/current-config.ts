import { loadConfigItems, type StoredConfigItem } from "../../store/config.js";
import type { Tx } from "../../store/index.js";
import type {
  ActivityTemplate,
  CurrentGoalConfig,
  Goal,
  Settings,
  Versioned,
} from "./types.js";

export const SETTINGS_KEY = "settings";

/**
 * The settings, goals and activity templates in force at `asOf` (default:
 * now), or null before the first seed is applied. Archived goals and templates
 * are left out.
 */
export async function loadGoalConfig(
  tx: Tx,
  userId: number,
  asOf?: Date
): Promise<CurrentGoalConfig | null> {
  const items = (await loadConfigItems(tx, userId, asOf)).filter(
    (i) => !i.archived
  );
  const settings = items.find((i) => i.kind === "settings");
  if (!settings) return null;
  return {
    settings: versioned<Settings>(settings),
    goals: items.filter((i) => i.kind === "goal").map(versioned<Goal>),
    templates: items
      .filter((i) => i.kind === "template")
      .map(versioned<ActivityTemplate>),
  };
}

// Bodies were validated by the seed schema before they were stored.
function versioned<T>(item: StoredConfigItem): Versioned<T> {
  return { ...(item.body as T), version: item.version };
}
