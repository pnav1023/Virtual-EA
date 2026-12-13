# The day scheduler is greedy, keeps blocks where they are, and reports what doesn't fit

The scheduler is a pure function: settings, activity templates, the day's activity requests, busy times, his reported energy and "avoid" list, the current revision and "now" go in; blocks and shortfalls come out, and every result is checked before it is returned. It places Sleep first, then meals, then activities by goal priority, on a 15-minute grid with the transition gap around every block and busy time. On a replan it first keeps every upcoming block that is still valid where it is, and only then places the rest, so a change moves as little as possible. If Sleep or a meal can't fit, kept activities give up their time (the only backtracking). Pranav has no fixed bedtime, meal windows or work hours, so the scheduler supplies the defaults below; each one is a single constant in `src/packages/planning/lib/plan-day.ts` and can become a setting when he asks.

- **Sleep** is centred on 03:00 local (23:00–07:00 for 8 hours), or on the middle of the sleep window if he sets one. It may move up to 6 hours from that so it stays a night, and is planned at full length if it fits anywhere in that range, else shorter in 15-minute steps, never under its minimum. A night belongs to the day whose evening it starts; the next day's plan carries it in.
- **Meals** are spread evenly from just after waking to 3 hours before Sleep, each placed as close to its spot as it fits. A meal is left out once the next meal's time has come, so a late start or a late wake-up never stacks meals.
- **Activities** go in the earliest free time in the preferred part of the day (morning before 12:00, afternoon 12:00–17:00, evening after 17:00), then anywhere in their windows. Alternatives are tried in his order; one is skipped if he is avoiding it, it needs more energy than he reported, or it has no window that day. With no energy report there is no energy limit. Activities are never shortened to fit: a splittable one may become two pieces (each at least its minimum), otherwise it is a shortfall.
- **Elapsed time** never changes: a block that has started stays exactly as planned. A block reported missed stays in the record, and is planned once more later the same day only if it fits without moving anything protected.

## Considered Options

- **A constraint solver** (CP-SAT or similar). Rejected for now: a greedy pass is explainable in one message, fast, and enough for one person's day. Revisit if real weeks show placements a solver would clearly beat.
- **Always replanning from scratch.** Rejected: small changes would reshuffle the whole day, which costs him attention and breaks the calendar he is looking at.
- **Compressing blocks to fit everything.** Rejected by the spec: protected blocks never go under their minimums, and missed work is reported, not crammed in.

## Consequences

Placement depends on the order requests are given in when priorities tie, so callers must pass them in a stable order. Weekly targets are not spread here: the weekly scheduler decides how much of each goal a day gets and passes it in as requests.
