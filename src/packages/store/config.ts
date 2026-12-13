import type { Actor, ConfigKind } from "./lib/schema.js";
import type { Tx } from "./index.js";

export type { ConfigKind } from "./lib/schema.js";

/** The latest version of one setting group, goal or activity template. */
export type StoredConfigItem = {
  kind: ConfigKind;
  key: string;
  version: number;
  body: Record<string, unknown>;
  archived: boolean;
};

/**
 * The latest version of every config item at `asOf` (default: now), archived
 * ones included, in the order the items were first created.
 */
export async function loadConfigItems(
  tx: Tx,
  userId: number,
  asOf?: Date
): Promise<StoredConfigItem[]> {
  let query = tx
    .selectFrom("config_items as i")
    .innerJoin("config_item_versions as v", "v.item_id", "i.id")
    .where("i.user_id", "=", userId);
  if (asOf) query = query.where("v.created_at", "<=", asOf);
  return query
    .distinctOn("i.id")
    .orderBy("i.id")
    .orderBy("v.version", "desc")
    .select(["i.kind", "i.key", "v.version", "v.body", "v.archived"])
    .execute();
}

/** Appends the next version of a config item, creating the item on first use. */
export async function appendConfigVersion(
  tx: Tx,
  entry: {
    userId: number;
    kind: ConfigKind;
    key: string;
    body: Record<string, unknown>;
    archived: boolean;
    actor: Actor;
  }
): Promise<number> {
  const item = await tx
    .insertInto("config_items")
    .values({ user_id: entry.userId, kind: entry.kind, key: entry.key })
    // A no-op update, so that returning("id") also yields an existing row.
    .onConflict((oc) =>
      oc.columns(["user_id", "kind", "key"]).doUpdateSet({ key: entry.key })
    )
    .returning("id")
    .executeTakeFirstOrThrow();

  const latest = await tx
    .selectFrom("config_item_versions")
    .where("item_id", "=", item.id)
    .select((eb) => eb.fn.max("version").as("version"))
    .executeTakeFirst();
  const version = (latest?.version ?? 0) + 1;

  await tx
    .insertInto("config_item_versions")
    .values({
      item_id: item.id,
      version,
      body: JSON.stringify(entry.body),
      archived: entry.archived,
      actor: entry.actor,
    })
    .execute();
  return version;
}
