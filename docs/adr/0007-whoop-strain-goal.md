# WHOOP workouts and the daily strain goal

Pranav asked (Dec 13, 2026) for WHOOP workouts and a daily goal ahead of the remaining slices: **Day Strain at least 75% of WHOOP's strain target for that day**. Workouts are read from WHOOP, never scheduled as **Plan blocks**, and planning never depends on WHOOP.

WHOOP's API has no strain target: the cycle's score is only strain, kilojoules and heart rate, and WHOOP doesn't publish how the app computes its target. So:

- **His number wins.** Once WHOOP has scored the morning recovery, the bot asks him once on Telegram for the **Strain target** the WHOOP app shows. A bare number in reply (or `/strain 12.4` at any time) sets that day's target.
- **Otherwise an estimate, labelled "estimated".** `6 + 0.11 × recovery`, clamped to 6–17 and rounded to 0.1. The line runs through WHOOP's published recovery bands (red 0–33% light strain 0–9, yellow moderate 10–13, green high 14+). It is not WHOOP's algorithm. With no scored recovery there is no target, and the day is recorded without a result.
- **Met** when Day Strain as WHOOP shows it (one decimal) is at least 75% of the target rounded up to one decimal. This matches the numbers he sees in the app and on Telegram.
- **A WHOOP day is a cycle**, which runs from falling asleep to falling asleep. It counts toward the day he wakes up, as sleep does (Q2): its date is the local date 12 hours after the cycle starts. A finished cycle (`end` set and scored) is evaluated once, with the target in force at that moment.

## Data and polling

The existing 15-minute cron (`nightly-ping`) syncs at most once per half hour (a `whoop_sync` claim per UTC half hour). Each sync reads the cycles that started in the last 48 hours, their recoveries until scored, and the workouts since the earliest of those cycles. They are stored as `metric_observations` with source `whoop` and are unique on `(user, source, metric, WHOOP ID)`. A rescored record updates its row in place. WHOOP sends no webhooks for cycles, and WHOOP recommends a reconciliation poll even with webhooks, so polling alone is enough. The cost is a delay of up to 30 minutes before the morning question.

## Tokens

The consent asks for `offline` so that WHOOP issues a refresh token. WHOOP rotates refresh tokens: each refresh invalidates the old pair, so two concurrent refreshes would lose the connection. The connection row is locked (`select … for update`) from reading the refresh token until the new pair is written in the same transaction. Only one caller refreshes; the others wait and then use the new token. Only the cron refreshes, five minutes before expiry. If a refresh is rejected, the connection is marked `needs_reconnect`, he's told once, and `/whoop` gives a new link. The consent link carries a one-time, 8-character state that expires after 15 minutes and ties the callback to him.

## Considered Options

- **A fixed target he sets once.** Rejected: he wants WHOOP's own daily target, which moves with recovery.
- **The target as kilojoules.** Strain is logarithmic, so 75% of the strain number is much less than 75% of the work. He asked for 75% of the number, so the goal compares strain.
- **WHOOP webhooks for recovery.** They would make the morning question immediate, but they need a public endpoint with signature checks and still a poll for cycles. Worth adding if the 30-minute delay bothers him.
- **Encrypting the tokens in the database.** Not done here. It would need another secret, and the database already holds his journal and health data. Revisit together with the Google tokens (slice 5).
