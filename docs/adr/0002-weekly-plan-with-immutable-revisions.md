# The plan is weekly, and every change is a new revision

The unit of planning is the Monday–Sunday week: on Sunday night the assistant plans the whole week, and each later change (a nightly revision, a message, his calendar edit, an external conflict, an undo) produces a new immutable revision of that week plan, recording its parent, trigger and actor. Pranav wants the shape of the week up front, and he wants an honest record of what was planned, what changed and who changed it; immutable revisions make that a query, and make undo "go back one revision".

## Considered Options

- **Daily plans generated each night**, as the spec describes. Simpler, but weekly targets (sessions a week, spreading rules) can't be honoured or reported until the week is nearly over.
- **Editing the plan in place with an audit log.** Rejected: reconstructing "what the plan was at 3 PM Tuesday" from a log is error-prone, and undo becomes a reverse-apply instead of a lookup.

## Consequences

Settings, goals and activity templates are versioned the same way (append-only versions), so a revision can be checked against the targets in force when it was made, and earlier periods keep their old targets after a goal changes.
