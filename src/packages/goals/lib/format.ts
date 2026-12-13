import {
  WEEKDAYS,
  type CurrentGoalConfig,
  type Goal,
  type Meal,
  type ProtectedBlock,
  type SpreadingRules,
} from "./types.js";

// Telegram rejects messages over 4096 characters.
const MAX_LENGTH = 4000;

export function formatGoals(config: CurrentGoalConfig | null): string {
  if (!config || config.goals.length === 0) {
    return "No goals yet. Apply a seed file to add them (see the README).";
  }
  const templateLabels = new Map(config.templates.map((t) => [t.key, t.label]));
  const active = config.goals
    .filter((g) => g.status === "active")
    .sort((a, b) => a.priority - b.priority);
  const paused = config.goals.filter((g) => g.status === "paused");

  const sections = active.map((goal, i) => {
    const lines = [
      `${i + 1}. ${goal.label}: ${describeTarget(goal)} (priority ${goal.priority})`,
    ];
    if (goal.templates.length > 0) {
      const labels = goal.templates.map((k) => templateLabels.get(k) ?? k);
      lines.push(`   Activities: ${labels.join(", ")}`);
    }
    if (goal.spreading?.hint) {
      lines.push(`   Your hint: "${goal.spreading.hint}"`);
    }
    if (goal.spreading) {
      lines.push(`   Rules: ${describeRules(goal.spreading.rules)}`);
    }
    return lines.join("\n");
  });
  if (active.length === 0) sections.push("No active goals.");
  if (paused.length > 0) {
    const list = paused.map((g) => `${g.label} (${describeTarget(g)})`);
    sections.push(`Paused: ${list.join("; ")}`);
  }
  return limit(["Your goals", ...sections].join("\n\n"));
}

export function formatSettings(config: CurrentGoalConfig | null): string {
  if (!config) {
    return "No settings yet. Apply a seed file to add them (see the README).";
  }
  const s = config.settings;
  const lines = [
    "Your settings",
    "",
    `Timezone: ${s.timezone}`,
    "Week: Monday to Sunday",
    `Review time: ${s.reviewTime}`,
    `Gap between blocks: ${s.transitionMinutes} min`,
    "",
    `Sleep: ${describeProtected(s.sleep)}`,
    ...s.meals.map((m) => `${m.label}: ${describeProtected(m)}`),
  ];
  return limit(lines.join("\n"));
}

function describeTarget(goal: Goal): string {
  const amount = goal.target.toLocaleString("en-US");
  const unit =
    goal.measure === "time"
      ? "min"
      : goal.measure === "sessions"
        ? goal.target === 1
          ? "session"
          : "sessions"
        : goal.unit;
  const limit = goal.direction === "at_most" ? "at most " : "";
  const average = goal.averagedOver ? ", averaged over the week" : "";
  return `${limit}${amount} ${unit} a ${goal.period}${average}`;
}

const PREFERRED_TIME = {
  morning: "mornings",
  afternoon: "afternoons",
  evening: "evenings",
} as const;

function describeRules(rules: SpreadingRules): string {
  const parts = [
    rules.days.length === WEEKDAYS.length
      ? "any day"
      : rules.days.map((d) => d[0]!.toUpperCase() + d.slice(1)).join(", "),
  ];
  if (rules.minRestDays > 0) {
    const days = rules.minRestDays === 1 ? "rest day" : "rest days";
    parts.push(`at least ${rules.minRestDays} ${days} between sessions`);
  }
  if (rules.maxPerDay !== null) parts.push(`at most ${rules.maxPerDay} a day`);
  if (rules.preferredTime !== "any") {
    parts.push(PREFERRED_TIME[rules.preferredTime]);
  }
  return parts.join("; ");
}

function describeProtected(block: ProtectedBlock | Meal): string {
  const where = block.window
    ? `between ${block.window.start} and ${block.window.end}`
    : "placed by the planner";
  return `${where}, ${duration(block.durationMinutes)} planned, never under ${duration(block.minimumMinutes)}`;
}

function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function limit(text: string): string {
  return text.length <= MAX_LENGTH
    ? text
    : `${text.slice(0, MAX_LENGTH - 20)}\n… (list shortened)`;
}
