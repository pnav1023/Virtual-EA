import type { ActivityTemplate, Goal } from "../../goals/index.js";
import type { ActivityRequest } from "./types.js";

/**
 * What a day should hold beyond Sleep and meals: active daily goals measured
 * in time or sessions that have activity templates. Quantity goals (steps,
 * nutrition) are tracked from his reports, not scheduled. A time target
 * longer than one session of its first template is split into equal
 * sessions.
 */
export function dayRequests(
  goals: Goal[],
  templateList: ActivityTemplate[]
): ActivityRequest[] {
  const templates = new Map(templateList.map((t) => [t.key, t]));
  return goals.flatMap((goal) => {
    if (goal.status !== "active" || goal.period !== "day") return [];
    const approved = goal.templates.filter((k) => templates.has(k));
    const first = templates.get(approved[0] ?? "");
    if (!first) return [];
    const request = (i: number, minutes: number | null): ActivityRequest => ({
      id: `${goal.key}:${i + 1}`,
      goalKey: goal.key,
      label: goal.label,
      templates: approved,
      minutes,
      priority: goal.priority,
      preferredTime: "any",
    });
    if (goal.measure === "sessions") {
      return Array.from({ length: goal.target }, (_, i) => request(i, null));
    }
    if (goal.measure === "time") {
      const sessions = Math.max(
        1,
        Math.ceil(goal.target / first.durationMinutes)
      );
      const minutes = Math.ceil(goal.target / sessions / 5) * 5;
      return Array.from({ length: sessions }, (_, i) => request(i, minutes));
    }
    return [];
  });
}
