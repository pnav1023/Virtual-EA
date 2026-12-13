# Packages

Each folder here is a **deep module**: a lot of behaviour behind a small interface.

```
src/packages/
  <name>/
    index.ts      ← an entry point (public). Import this from outside.
    fake.ts       ← another entry point. Packages may expose several.
    lib/          ← implementation: hidden from outside.
    tests/        ← co-located tests and fixtures (private).
```

**Import only through a package's entry points (its root files).** Code outside a package may import its root files, never anything in its subfolders.

**A package's own files import each other freely.** Other packages are still reached only through their entry points.

**Tests go through the entry points too.** Files in `<pkg>/tests/` may import any package's entry points and their own fixtures, never internals, not even their own package's.

**No dependency cycles.**

Don't write barrel files that re-export a whole subtree. Expose several small entry points instead (`index.ts`, `fake.ts`, `testing.ts`, `admin.ts`).

Run `npm run lint:boundaries` to check these rules. It also runs in CI and in the pre-commit hook.

## Current packages

| Package      | Entry points                                                     | Owns                                                                                                                                              |
| ------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `store`      | `index.ts`, `config.ts`, `plans.ts`, `calendar.ts`, `testing.ts` | Postgres connection, migrations and every SQL query                                                                                               |
| `messaging`  | `index.ts`, `fake.ts`, `admin.ts`                                | The Telegram adapter, update parsing and an in-memory fake                                                                                        |
| `intake`     | `index.ts`                                                       | Handling one webhook update: allowlist, dedupe, storage, reply                                                                                    |
| `goals`      | `index.ts`, `seed.ts`                                            | Settings, goals and activity templates: seed validation, versioned storage, `/goals` and `/settings` text                                         |
| `jobs`       | `index.ts`                                                       | Scheduled jobs (the nightly ping and the Sunday-night weekly plan)                                                                                |
| `planning`   | `index.ts`                                                       | The pure day and week schedulers: weekly targets spread into sessions, then Sleep, meals and activities placed around busy times, with shortfalls |
| `plans`      | `index.ts`                                                       | Day and week plans as immutable revisions (actor, trigger, parent) and the `/today` and `/week` text                                              |
| `calendar`   | `index.ts`, `fake.ts`                                            | Google OAuth (`/calendar`), the managed calendar and publishing the week plans to it, with per-event sync status and retries; an in-memory fake   |
| `encryption` | `index.ts`                                                       | Sealing secrets at rest, such as OAuth tokens, with AES-256-GCM bound to a context                                                                |
