import { MINUTE } from "./time.js";
import type { DayInput, DayPlan, Interval, PlanBlock } from "./types.js";

/**
 * Checks the rules every plan must keep, whatever produced it. A violation is
 * a bug, so it throws instead of returning a plan that breaks a guarantee.
 */
export function assertValid(input: DayInput, plan: DayPlan): void {
  const problems: string[] = [];
  const now = input.now.getTime();
  const gap = input.settings.transitionMinutes * MINUTE;

  const started = [
    ...(input.carriedIn ? [input.carriedIn] : []),
    ...(input.previous ?? []).filter((b) => b.start.getTime() < now),
  ];
  for (const b of started) {
    if (!plan.blocks.some((p) => sameBlock(p, b))) {
      problems.push(`${b.id} has started and must not change`);
    }
  }

  const fresh = plan.blocks.filter(
    (p) => !started.some((b) => sameBlock(p, b))
  );
  for (const b of fresh) {
    if (b.start.getTime() < now) problems.push(`${b.id} starts in the past`);
    if (b.end <= b.start) problems.push(`${b.id} has no length`);
  }

  const others: Interval[] = [...plan.blocks, ...(input.busy ?? [])];
  for (const b of fresh) {
    for (const o of others) {
      if (o === b) continue;
      const apart =
        b.end.getTime() + gap <= o.start.getTime() ||
        o.end.getTime() + gap <= b.start.getTime();
      if (!apart) problems.push(`${b.id} is too close to another block`);
    }
  }

  const { sleep, meals } = input.settings;
  for (const b of fresh) {
    const minimum =
      b.kind === "sleep"
        ? sleep.minimumMinutes
        : b.kind === "meal"
          ? meals.find((m) => m.key === b.key)?.minimumMinutes
          : input.templates.find((t) => t.key === b.key)?.minimumMinutes;
    if (minimum !== undefined && minutes(b) < minimum) {
      problems.push(`${b.id} is shorter than its minimum`);
    }
  }

  if (problems.length > 0) {
    throw new Error(`Invalid day plan: ${problems.join("; ")}`);
  }
}

function sameBlock(a: PlanBlock, b: PlanBlock): boolean {
  return (
    a.id === b.id &&
    a.start.getTime() === b.start.getTime() &&
    a.end.getTime() === b.end.getTime()
  );
}

function minutes(b: Interval): number {
  return (b.end.getTime() - b.start.getTime()) / MINUTE;
}
