import type {
  ActivityTemplate,
  EnergyLevel,
  Settings,
  SpreadingRules,
} from "../../goals/index.js";

export type Interval = { start: Date; end: Date };

export type BlockKind = "sleep" | "meal" | "activity";

/** One placed block. Its id stays the same across revisions. */
export type PlanBlock = {
  id: string;
  kind: BlockKind;
  /** "sleep", the meal's key, or the activity template's key. */
  key: string;
  label: string;
  goalKey: string | null;
  start: Date;
  end: Date;
};

/** Something the day should hold toward a goal, beyond Sleep and meals. */
export type ActivityRequest = {
  /** Stable across revisions, e.g. "reading:1". */
  id: string;
  goalKey: string;
  label: string;
  /** Approved alternatives, most preferred first. */
  templates: string[];
  /** Time toward a time goal; null for one session at the template's own length. */
  minutes: number | null;
  /** 1 is the highest. */
  priority: number;
  preferredTime: SpreadingRules["preferredTime"];
};

export type ShortfallReason = "no_time" | "energy" | "avoided" | "no_window";

/** What didn't fit. It is reported, never made up later. */
export type Shortfall = {
  kind: BlockKind;
  key: string;
  goalKey: string | null;
  label: string;
  wantedMinutes: number;
  plannedMinutes: number;
  reason: ShortfallReason;
};

export type DayInput = {
  /** The local date planned, YYYY-MM-DD in settings.timezone. */
  date: string;
  /** Nothing that starts before now is added, moved or removed. */
  now: Date;
  settings: Pick<
    Settings,
    "timezone" | "transitionMinutes" | "sleep" | "meals"
  >;
  templates: ActivityTemplate[];
  requests: ActivityRequest[];
  /** Fixed busy times (his other calendars). Never overlapped. */
  busy?: Interval[];
  /** The energy he reported for the rest of the day; activities needing more are left out. */
  energy?: EnergyLevel | null;
  /** Template keys he asked to avoid today, e.g. because of pain. */
  avoid?: string[];
  /** The day's current revision, empty for its first plan. */
  previous?: PlanBlock[];
  /** Last night's Sleep block from the previous day's plan, when it runs into this day. */
  carriedIn?: PlanBlock | null;
  /** Ids of elapsed blocks in `previous` that didn't happen. */
  missed?: string[];
};

export type DayPlan = {
  /** Every block that overlaps the day, in time order. */
  blocks: PlanBlock[];
  shortfalls: Shortfall[];
};
