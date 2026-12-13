import { sql } from "kysely";
import { expect, it } from "vitest";
import { ensureUser } from "../src/packages/store/index.js";
import {
  appendPlanRevision,
  latestPlanRevision,
} from "../src/packages/store/plans.js";
import { ALLOWED_USER_ID, useHarness } from "./support/harness.js";

const ctx = useHarness();

const revision = (userId: number, trigger: string) => ({
  userId,
  kind: "day" as const,
  startDate: "2026-12-14",
  trigger,
  actor: "assistant" as const,
  blocks: [],
  shortfalls: [],
  inputs: {},
});

it("chains each revision to the one it replaces", async () => {
  const userId = await ensureUser(ctx.db, ALLOWED_USER_ID);
  const first = await appendPlanRevision(ctx.db, revision(userId, "first"));
  const second = await appendPlanRevision(ctx.db, revision(userId, "second"));

  expect(
    await latestPlanRevision(ctx.db, userId, "day", "2026-12-14")
  ).toMatchObject({
    id: second.id,
    number: 2,
    parentId: first.id,
    trigger: "second",
  });
});

it("refuses to rewrite or delete a stored revision", async () => {
  const userId = await ensureUser(ctx.db, ALLOWED_USER_ID);
  await appendPlanRevision(ctx.db, revision(userId, "first"));

  await expect(
    sql`update plan_revisions set trigger = 'edited'`.execute(ctx.db)
  ).rejects.toThrow(/immutable/);
  await expect(sql`delete from plan_revisions`.execute(ctx.db)).rejects.toThrow(
    /immutable/
  );
});
