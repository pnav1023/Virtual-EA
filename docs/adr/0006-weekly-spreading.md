# Weekly targets are spread into sessions first, then each day is planned

The week scheduler (`planWeek`) turns each weekly goal into sessions, decides which days get them, and then plans each day in turn with the day scheduler from [ADR 0005](0005-greedy-day-scheduler.md), passing that day's sessions in as requests. Deciding the days before any times keeps the spreading rules (allowed days, rest days between sessions, the most sessions per day) in one place, and leaves the day scheduler unchanged.

- **Sessions.** A sessions goal is that many sessions. A time goal is cut into sessions the length of its first activity template (150 min with 40-minute walks is four sessions, the last rounded up to whole 5 minutes). Sessions that have started this week count toward the target; a session reported missed doesn't.
- **Daily cap.** The spreading rules' most per day, or without one, the even share: the remaining sessions divided by the allowed days left, rounded up. A goal with no spreading hint may use every day.
- **Which days.** Upcoming days from the current revision are kept if they still follow the rules, so a replan moves as little as possible. The rest are spread evenly: first one session from the middle of each of n equal stretches of the free days, then evenly from the first free day to the last, then the earliest days that follow the rules. Two strength sessions on weekdays with two rest days between land on Monday and Friday.
- **When a day can't fit its session**, the session moves to the next allowed day that follows the rules and is under its cap. If there is none, it is a shortfall for the week.
- **A miss mid-week** is respread over the days left with the same rules. Nothing is doubled up to catch up: what doesn't fit within the caps and rest days is reported as a shortfall.

The week plan is created on Sunday at the review time by the cron job (`runWeeklyPlan`), and stored as revision 1 of that week's plan, with later replans as child revisions. `/week` on a week with no plan plans the rest of it from now, keeping any days already planned with `/today`; after that `/today` shows its day from the week plan.

## Considered Options

- **Planning day by day and carrying unmet sessions forward.** Rejected: late in the week it doubles up sessions or breaks rest days, which the spec forbids.
- **One solver over the whole week.** Rejected for the same reasons as in ADR 0005; the two-step greedy pass is explainable in a message.

## Consequences

Only weekly goals with activity templates are spread. Daily goals still go to every day as before, and quantity goals (steps, nutrition) are tracked, not scheduled. Energy and the "avoid" list apply to today only, since they are reported for the day.
