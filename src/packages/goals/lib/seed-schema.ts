import { z } from "zod";
import {
  ENERGY_LEVELS,
  WEEKDAYS,
  type ActivityTemplate,
  type Goal,
  type GoalConfig,
  type Meal,
  type ProtectedBlock,
  type Settings,
} from "./types.js";

export const KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

const key = z.string().regex(KEY_PATTERN, {
  error: "must be lowercase letters, digits and dashes",
});
const label = z.string().trim().min(1, { error: "can't be empty" });
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, {
  error: "must be a 24-hour time (HH:MM)",
});
const minutes = z
  .number()
  .int({ error: "must be a whole number of minutes" })
  .positive({ error: "must be more than 0" });
const timeZone = z
  .string()
  .refine(isValidTimeZone, { error: "must be an IANA time zone" });
const weekdays = z.array(z.enum(WEEKDAYS)).min(1, { error: "can't be empty" });

const windowSchema = z.strictObject({ start: localTime, end: localTime });

const protectedBlockFields = {
  window: windowSchema,
  duration_minutes: minutes,
  minimum_minutes: minutes,
};

type RawProtectedBlock = {
  window: { start: string; end: string };
  duration_minutes: number;
  minimum_minutes: number;
};

function toProtectedBlock(b: RawProtectedBlock): ProtectedBlock {
  return {
    window: b.window,
    durationMinutes: b.duration_minutes,
    minimumMinutes: b.minimum_minutes,
  };
}

const sleepSchema = z
  .strictObject(protectedBlockFields)
  .superRefine((b, ctx) => {
    checkMinimum(b, ctx);
    // Sleep usually crosses midnight, so the window wraps.
    const length =
      (toMinutes(b.window.end) - toMinutes(b.window.start) + 1440) % 1440;
    checkWindowLength(
      b.window,
      length,
      b.duration_minutes,
      "duration_minutes",
      ["window"],
      ctx
    );
  })
  .transform(toProtectedBlock);

const mealSchema = z
  .strictObject({
    key,
    label,
    ...protectedBlockFields,
    window: windowSchema.optional(),
  })
  .superRefine((m, ctx) => {
    checkMinimum(m, ctx);
    if (m.window) {
      checkSameDayWindow(
        m.window,
        m.duration_minutes,
        "duration_minutes",
        ["window"],
        ctx
      );
    }
  })
  .transform((m): Meal => ({
    key: m.key,
    label: m.label,
    window: m.window ?? null,
    durationMinutes: m.duration_minutes,
    minimumMinutes: m.minimum_minutes,
  }));

const DEFAULT_MEALS = [
  {
    key: "breakfast",
    label: "Breakfast",
    duration_minutes: 30,
    minimum_minutes: 15,
  },
  { key: "lunch", label: "Lunch", duration_minutes: 45, minimum_minutes: 30 },
  { key: "dinner", label: "Dinner", duration_minutes: 45, minimum_minutes: 30 },
];

const settingsSchema = z
  .strictObject({
    timezone: timeZone,
    week_start: z.literal("monday", { error: "only monday is supported" }),
    review_time: localTime,
    transition_minutes: z
      .number()
      .int({ error: "must be a whole number of minutes" })
      .min(0, { error: "can't be negative" })
      .default(10),
    sleep: sleepSchema,
    // Omitted meals mean the usual three; `meals: []` means none.
    meals: z.array(mealSchema).prefault(DEFAULT_MEALS),
  })
  .transform((s): Settings => ({
    timezone: s.timezone,
    weekStart: s.week_start,
    reviewTime: s.review_time,
    transitionMinutes: s.transition_minutes,
    sleep: s.sleep,
    meals: s.meals,
  }));

const spreadingSchema = z.strictObject({
  hint: z.string().trim().min(1, { error: "can't be empty" }).optional(),
  rules: z.strictObject({
    days: weekdays.default([...WEEKDAYS]),
    min_rest_days: z
      .number()
      .int({ error: "must be a whole number" })
      .min(0, { error: "can't be negative" })
      .max(6, { error: "can't be more than 6" })
      .default(0),
    max_per_day: z
      .number()
      .int({ error: "must be a whole number" })
      .positive({ error: "must be more than 0" })
      .optional(),
    preferred_time: z
      .enum(["morning", "afternoon", "evening", "any"])
      .default("any"),
  }),
});

const goalSchema = z
  .strictObject({
    key,
    label,
    measure: z.enum(["time", "sessions", "quantity"]),
    unit: z.string().trim().min(1, { error: "can't be empty" }).optional(),
    period: z.enum(["day", "week"]),
    direction: z.enum(["at_least", "at_most"]).default("at_least"),
    averaged_over: z.literal("week", { error: "must be week" }).optional(),
    target: z.number().positive({ error: "must be more than 0" }),
    priority: z
      .number()
      .int({ error: "must be a whole number" })
      .positive({ error: "must be 1 or more" }),
    status: z.enum(["active", "paused"]).default("active"),
    templates: z.array(key).default([]),
    spreading: spreadingSchema.optional(),
  })
  .superRefine((g, ctx) => {
    if (g.measure === "quantity" && g.unit === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["unit"],
        message: "required when measure is quantity",
      });
    }
    if (g.measure !== "quantity" && g.unit !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["unit"],
        message: "only allowed when measure is quantity",
      });
    }
    if (g.measure === "sessions" && !Number.isInteger(g.target)) {
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: "must be a whole number of sessions",
      });
    }
    if (g.averaged_over && g.period !== "day") {
      ctx.addIssue({
        code: "custom",
        path: ["averaged_over"],
        message: "only daily goals can be averaged over a week",
      });
    }
    if (g.spreading && g.direction !== "at_least") {
      ctx.addIssue({
        code: "custom",
        path: ["spreading"],
        message: "only at_least goals can be spread",
      });
    }
    if (g.spreading && g.period !== "week") {
      ctx.addIssue({
        code: "custom",
        path: ["spreading"],
        message: "only weekly goals can be spread",
      });
    }
    const rules = g.spreading?.rules;
    if (rules && rules.min_rest_days > 0 && (rules.max_per_day ?? 2) > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["spreading", "rules", "max_per_day"],
        message: "must be 1 when min_rest_days is set",
      });
    }
    if (g.measure === "sessions" && rules?.max_per_day !== undefined) {
      const capacity = rules.days.length * rules.max_per_day;
      if (g.target > capacity) {
        ctx.addIssue({
          code: "custom",
          path: ["target"],
          message: `${g.target} sessions can't fit on ${rules.days.length} allowed days at ${rules.max_per_day} a day`,
        });
      }
    }
  })
  .transform((g): Goal => ({
    key: g.key,
    label: g.label,
    measure: g.measure,
    unit:
      g.measure === "time"
        ? "minutes"
        : g.measure === "sessions"
          ? "sessions"
          : (g.unit ?? ""),
    period: g.period,
    direction: g.direction,
    averagedOver: g.averaged_over ?? null,
    target: g.target,
    priority: g.priority,
    status: g.status,
    templates: g.templates,
    spreading: g.spreading
      ? {
          hint: g.spreading.hint ?? null,
          rules: {
            days: g.spreading.rules.days,
            minRestDays: g.spreading.rules.min_rest_days,
            maxPerDay: g.spreading.rules.max_per_day ?? null,
            preferredTime: g.spreading.rules.preferred_time,
          },
        }
      : null,
  }));

const templateSchema = z
  .strictObject({
    key,
    label,
    duration_minutes: minutes,
    minimum_minutes: minutes,
    split: z.boolean().default(false),
    energy: z.enum(ENERGY_LEVELS),
    windows: z
      .array(
        z.strictObject({
          days: weekdays.default([...WEEKDAYS]),
          start: localTime,
          end: localTime,
        })
      )
      .default([]),
    location: z.string().trim().min(1).optional(),
    prerequisites: z.array(z.string().trim().min(1)).default([]),
    instructions: z.string().trim().min(1).optional(),
  })
  .superRefine((t, ctx) => {
    checkMinimum(t, ctx);
    t.windows.forEach((w, i) =>
      checkSameDayWindow(
        w,
        t.minimum_minutes,
        "minimum_minutes",
        ["windows", i],
        ctx
      )
    );
  })
  .transform((t): ActivityTemplate => ({
    key: t.key,
    label: t.label,
    durationMinutes: t.duration_minutes,
    minimumMinutes: t.minimum_minutes,
    splittable: t.split,
    energy: t.energy,
    windows: t.windows,
    location: t.location ?? null,
    prerequisites: t.prerequisites,
    instructions: t.instructions ?? null,
  }));

export const seedSchema = z
  .strictObject({
    settings: settingsSchema,
    goals: z.array(goalSchema).default([]),
    templates: z.array(templateSchema).default([]),
  })
  .superRefine((seed, ctx) => {
    checkUniqueKeys(seed.settings.meals, ["settings", "meals"], ctx);
    checkUniqueKeys(seed.goals, ["goals"], ctx);
    checkUniqueKeys(seed.templates, ["templates"], ctx);
    const templateKeys = new Set(seed.templates.map((t) => t.key));
    seed.goals.forEach((goal, i) => {
      for (const t of goal.templates) {
        if (!templateKeys.has(t)) {
          ctx.addIssue({
            code: "custom",
            path: ["goals", i, "templates"],
            message: `no template has the key "${t}"`,
          });
        }
      }
    });
  }) satisfies z.ZodType<GoalConfig>;

type Ctx = z.RefinementCtx;

function checkMinimum(
  b: { duration_minutes: number; minimum_minutes: number },
  ctx: Ctx
) {
  if (b.minimum_minutes > b.duration_minutes) {
    ctx.addIssue({
      code: "custom",
      path: ["minimum_minutes"],
      message: `can't be more than duration_minutes (${b.duration_minutes})`,
    });
  }
}

function checkSameDayWindow(
  w: { start: string; end: string },
  needed: number,
  neededField: string,
  path: (string | number)[],
  ctx: Ctx
) {
  const length = toMinutes(w.end) - toMinutes(w.start);
  if (length <= 0) {
    ctx.addIssue({
      code: "custom",
      path,
      message: "must end after it starts, on the same day",
    });
    return;
  }
  checkWindowLength(w, length, needed, neededField, path, ctx);
}

function checkWindowLength(
  w: { start: string; end: string },
  length: number,
  needed: number,
  neededField: string,
  path: (string | number)[],
  ctx: Ctx
) {
  if (length < needed) {
    ctx.addIssue({
      code: "custom",
      path,
      message: `${w.start}–${w.end} is ${length} minutes, shorter than ${neededField} (${needed})`,
    });
  }
}

function checkUniqueKeys(
  items: { key: string }[],
  path: (string | number)[],
  ctx: Ctx
) {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (seen.has(item.key)) {
      ctx.addIssue({
        code: "custom",
        path: [...path, i],
        message: `key "${item.key}" is used twice`,
      });
    }
    seen.add(item.key);
  });
}

function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
