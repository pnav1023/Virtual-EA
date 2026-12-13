# The managed calendar is published from a staged outbox, keyed by block id

Postgres is the source of truth and the managed calendar is a projection of it. Publishing runs in two steps, from the 15-minute cron (`runCalendarSync`) and once right after he connects:

- **Staging** writes, in one transaction, what every upcoming calendar event should be: the future blocks of the latest revisions of this week and next week, each as a `calendar_events` row with the wanted body and its hash. A row whose block left the plan wants deletion. A row whose hash already matches what Google last accepted needs nothing.
- **Pushing** sends each row that differs from what Google last accepted, one row lock at a time (`for update skip locked`), so two syncs never push the same event. The event id is the block id in base32hex: inserting it again gets a 409, which becomes a full update, so publishing twice never duplicates an event, and an event always names its block.

Each row keeps its sync status. A failed push is retried with backoff (10 minutes, doubling, at most 6 hours). Once any event has failed twice he gets one "sync incomplete" message, and another only after everything has synced again. A row whose event has started before Google accepted it is marked lapsed and left alone, so elapsed time on the calendar is never edited. An access token Google refuses is refreshed on the next run, and a refused refresh token marks the connection lost, which he is told once. A missing calendar (deleted, or belonging to another Google account after a reconnect) is created again and refilled.

OAuth tokens are sealed with AES-256-GCM before they are stored (`encryption` package), each bound to its purpose and user, with the key in the `TOKEN_ENCRYPTION_KEY` shared variable.

## Considered Options

- **Calling Google inside the transaction that saves a revision.** Rejected: an outage would block replanning, and the spec keeps the plan in the database whatever the calendar does.
- **Google's own event ids, stored on the row.** Rejected: a crash between the insert and storing the id duplicates the event.
- **Publishing only when a revision is saved.** Rejected: each place that saves revisions would need to remember it. Staging from the latest revisions every run catches all of them, and costs one comparison per upcoming block.

## Consequences

A change reaches the calendar within 15 minutes, not instantly. Day plans made with `/today` before a week is planned are not published. Slice 7 can read his edits back by decoding event ids into block ids.
