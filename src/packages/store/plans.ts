import type { Actor, PlanKind } from "./lib/schema.js";
import type { Tx } from "./index.js";

export type { PlanKind } from "./lib/schema.js";

export type StoredPlanRevision = {
  id: number;
  number: number;
  parentId: number | null;
  trigger: string;
  actor: Actor;
  blocks: unknown[];
  shortfalls: unknown[];
  inputs: Record<string, unknown>;
  createdAt: Date;
};

/** The latest revision of a plan, or null if it has none. */
export async function latestPlanRevision(
  tx: Tx,
  userId: number,
  kind: PlanKind,
  startDate: string
): Promise<StoredPlanRevision | null> {
  const row = await tx
    .selectFrom("plan_revisions as r")
    .innerJoin("plans as p", "p.id", "r.plan_id")
    .where("p.user_id", "=", userId)
    .where("p.kind", "=", kind)
    .where("p.start_date", "=", startDate)
    .orderBy("r.number", "desc")
    .select([
      "r.id",
      "r.number",
      "r.parent_id",
      "r.trigger",
      "r.actor",
      "r.blocks",
      "r.shortfalls",
      "r.inputs",
      "r.created_at",
    ])
    .executeTakeFirst();
  if (!row) return null;
  return {
    id: row.id,
    number: row.number,
    parentId: row.parent_id,
    trigger: row.trigger,
    actor: row.actor,
    blocks: row.blocks,
    shortfalls: row.shortfalls,
    inputs: row.inputs,
    createdAt: row.created_at,
  };
}

/**
 * Appends the next revision of a plan, creating the plan on first use. Its
 * parent is the revision it replaces. Returns the new revision's number.
 */
export async function appendPlanRevision(
  tx: Tx,
  revision: {
    userId: number;
    kind: PlanKind;
    startDate: string;
    trigger: string;
    actor: Actor;
    blocks: unknown[];
    shortfalls: unknown[];
    inputs: Record<string, unknown>;
  }
): Promise<{ id: number; number: number }> {
  const plan = await tx
    .insertInto("plans")
    .values({
      user_id: revision.userId,
      kind: revision.kind,
      start_date: revision.startDate,
    })
    // A no-op update, so that returning("id") also yields an existing row.
    .onConflict((oc) =>
      oc
        .columns(["user_id", "kind", "start_date"])
        .doUpdateSet({ kind: revision.kind })
    )
    .returning("id")
    .executeTakeFirstOrThrow();

  const parent = await tx
    .selectFrom("plan_revisions")
    .where("plan_id", "=", plan.id)
    .orderBy("number", "desc")
    .select(["id", "number"])
    .executeTakeFirst();

  return tx
    .insertInto("plan_revisions")
    .values({
      plan_id: plan.id,
      number: (parent?.number ?? 0) + 1,
      parent_id: parent?.id ?? null,
      trigger: revision.trigger,
      actor: revision.actor,
      blocks: JSON.stringify(revision.blocks),
      shortfalls: JSON.stringify(revision.shortfalls),
      inputs: JSON.stringify(revision.inputs),
    })
    .returning(["id", "number"])
    .executeTakeFirstOrThrow();
}
