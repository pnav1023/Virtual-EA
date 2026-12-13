# Schedule all 24 hours, with Sleep and meals as protected blocks

The scheduler places every hour of the day, including a visible Sleep block (never split) and meal blocks. The assistant may move Sleep and meals like anything else, but never plans them shorter than the minimums in his settings. Pranav tracks sleep as a goal and wants the whole day decided for him; leaving sleep and meals as unplanned gaps would let goal activities squeeze them.

## Considered Options

- **Plan only waking hours** (the spec's framing), with sleep as a fixed boundary. Rejected because sleep timing is something he wants planned, and a fixed boundary can't move when a late night happens.
- **Treat Sleep and meals as ordinary activity templates.** Rejected: they must happen every day and have a hard floor, which ordinary templates (planned toward weekly targets, droppable on a busy day) don't.

## Consequences

The planned Sleep block is never evidence of sleep: actual sleep comes from his report (and later WHOOP) and counts toward the day it ends.
