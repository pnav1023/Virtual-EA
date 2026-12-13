/** A 24-hour local wall-clock time, "HH:MM". */
export type LocalTime = string;

export const WEEKDAYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const ENERGY_LEVELS = ["low", "normal", "high"] as const;
export type EnergyLevel = (typeof ENERGY_LEVELS)[number];

export type TimeWindow = { start: LocalTime; end: LocalTime };

/** A protected daily block (Sleep or a meal) that is never planned below its minimum. */
export type ProtectedBlock = {
  window: TimeWindow;
  durationMinutes: number;
  minimumMinutes: number;
};

/** A meal with no window is placed by the planner. */
export type Meal = Omit<ProtectedBlock, "window"> & {
  key: string;
  label: string;
  window: TimeWindow | null;
};

export type Settings = {
  timezone: string;
  weekStart: "monday";
  reviewTime: LocalTime;
  transitionMinutes: number;
  sleep: ProtectedBlock;
  meals: Meal[];
};

/**
 * How progress toward a goal is counted: `time` in minutes, `sessions` as a
 * count of sessions, `quantity` in the goal's own unit (which needs a reported
 * number to be credited).
 */
export type Measure = "time" | "sessions" | "quantity";

export type SpreadingRules = {
  days: Weekday[];
  /** Full days without a session between two sessions. */
  minRestDays: number;
  /** null: no cap beyond what fits. */
  maxPerDay: number | null;
  preferredTime: "morning" | "afternoon" | "evening" | "any";
};

export type Goal = {
  key: string;
  label: string;
  measure: Measure;
  unit: string;
  period: "day" | "week";
  /** at_most makes the target a limit, never to be exceeded. */
  direction: "at_least" | "at_most";
  /** "week": a daily target met on average over the week, not every day. */
  averagedOver: "week" | null;
  target: number;
  /** 1 is the highest. */
  priority: number;
  status: "active" | "paused";
  /** Keys of the approved activity templates, each an alternative for the others. */
  templates: string[];
  spreading: { hint: string | null; rules: SpreadingRules } | null;
};

export type TemplateWindow = TimeWindow & { days: Weekday[] };

export type ActivityTemplate = {
  key: string;
  label: string;
  durationMinutes: number;
  /** The shortest useful length, and the smallest chunk when split. */
  minimumMinutes: number;
  splittable: boolean;
  energy: EnergyLevel;
  /** Empty: any waking time. */
  windows: TemplateWindow[];
  location: string | null;
  prerequisites: string[];
  /** Shown in the calendar event's description. */
  instructions: string | null;
};

/** The configuration a seed file describes. */
export type GoalConfig = {
  settings: Settings;
  goals: Goal[];
  templates: ActivityTemplate[];
};

export type Versioned<T> = T & { version: number };

/** The configuration in force, with the version of each part. */
export type CurrentGoalConfig = {
  settings: Versioned<Settings>;
  goals: Versioned<Goal>[];
  templates: Versioned<ActivityTemplate>[];
};
