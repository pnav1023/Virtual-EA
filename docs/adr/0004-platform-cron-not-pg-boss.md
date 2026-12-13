# Scheduled work runs as platform cron jobs, not a pg-boss worker

Scheduled jobs (the nightly ping now; the Sunday plan, nightly review and calendar polling later) run as the hosting platform's cron jobs, started every 15 minutes. Each run checks the local time in his timezone and claims a run key in Postgres, so it happens at most once. The original plan assumed pg-boss in an always-on worker; a platform cron needs no extra process, and a frequent cron plus an idempotent claim stays correct across daylight saving changes and catches up after a missed run. Any host that can run a command on a cron schedule works, so this doesn't tie the app to one platform.

## Considered Options

- **pg-boss with cron schedules in an always-on worker.** Rejected for now: an extra always-on process for a handful of jobs, and its own schema to migrate. Worth revisiting if jobs need queued retries with backoff (for example calendar publishing in slice 5).

## Consequences

Each job must be safe to run every 15 minutes: it decides from local time whether it is due, and claims `(user, job, run key)` in the same transaction as its effect.
