# Virtual EA

A personal executive assistant for one person. He sets **Goals** once; the assistant plans his whole week, all 24 hours, and replans when the day changes, so he doesn't have to decide what's next.

## Configuration

**Settings**:
His timezone, the Monday-to-Sunday **Week**, the **Review time**, the gap left between **Plan blocks**, and the **Protected blocks**.

**Seed file**:
The file that describes all of his **Settings**, **Goals** and **Activity templates** at once. Applying it makes the stored configuration match it.
_Avoid_: config file, onboarding file

**Version**:
One immutable state of the **Settings**, a **Goal** or an **Activity template**. A change adds a version; earlier periods keep the version that was in force then.

**Archived**:
A **Goal** or **Activity template** no longer in use. Its history is kept.
_Avoid_: deleted

**Review time**:
The local time of the nightly **Reflection**.

## Goals

**Goal**:
A target he owns: a **Measure**, a period (day or **Week**), a **Target**, a priority and its approved **Activity templates**. Only he changes it. Sleep is a goal.
_Avoid_: habit, objective

**Measure**:
How progress toward a **Goal** is counted: time (minutes), sessions, or a quantity in its own unit such as steps.
_Avoid_: metric (when meaning the counting rule)

**Target**:
The amount of a **Goal** wanted in one period.

**Limit**:
A **Target** that must not be exceeded, such as at most 1,750 kcal a day.
_Avoid_: cap, maximum goal

**Weekly average**:
A daily **Target** met on average over the **Week** rather than every day.

**Paused**:
A **Goal** that is kept but not planned for until he resumes it.

**Spreading hint**:
His own words on how a weekly **Target** is spread over the **Week**.

**Spreading rules**:
What the planner follows for a **Spreading hint**: allowed days, the rest days needed between sessions, the most sessions per day and a preferred time of day.

**Session**:
One placed piece of a weekly **Target**: one of a sessions goal, or one template-length piece of a time goal.

**Daily cap**:
The most **Sessions** of a **Goal** in one day: from its **Spreading rules**, or else its even share of the days left.

**Shortfall**:
The part of a **Target** that no longer fits. It is reported, never made up later.
_Avoid_: failure, deficit, debt

## Scheduling

**Activity template**:
A reusable definition of something that can be scheduled toward a **Goal**: its length, **Minimum**, windows, energy needed, and whether it can be split.
_Avoid_: activity, task

**Approved alternative**:
Another **Activity template** of the same **Goal**, which can stand in for the planned one.
_Avoid_: substitute goal

**Protected block**:
Sleep or a meal: planned every day, inside its window if it has one, and never shorter than its **Minimum**.
_Avoid_: routine, constraint

**Minimum**:
The shortest a block may be planned. For a **Protected block** it is never gone below; for an **Activity template** it is the shortest useful length, and the smallest piece when split.
_Avoid_: constraint, boundary

**Week**:
Monday to Sunday in his timezone. Days run midnight to midnight.

**Transition**:
The gap left between **Plan blocks**, and between a block and a **Fixed commitment**.
_Avoid_: buffer

**Day plan**:
The schedule for one day, made of a chain of **Revisions**. A night's Sleep belongs to the day whose evening it starts, and the next day's plan carries it in.

**Elapsed**:
A **Plan block** that has started. It is never moved, shortened or removed; what really happened is its **Outcome**.

**Missed**:
An **Elapsed** block that didn't happen. It is planned once more later the same day only if it fits; otherwise it is a **Shortfall**.

**Week plan**:
The schedule for one **Week**, made of a chain of **Revisions**. Revision 1 is made on Sunday night; once it exists, each **Day plan** of that week is read from it.
_Avoid_: calendar (which only shows it)

**Revision**:
An immutable snapshot of the **Week plan**, recording its parent, its trigger and its **Actor**.

**Plan block**:
One placed **Activity template** or **Protected block** in a **Revision**. It keeps its identity across **Revisions**.
_Avoid_: event (which is its calendar copy)

**Lock**:
A **Plan block** pinned because he asked by message. His calendar edits don't lock.
_Avoid_: override

**Fixed commitment**:
An event on one of his other calendars. Read, never changed.

**Replan**:
Making a new **Revision** for the rest of the **Week**.
_Avoid_: goal edit

**Actor**:
Who made a change: the assistant, him by message, him by calendar edit, or him through the **Seed file**.

## Calendar

**Managed calendar**:
The Google calendar the assistant created for itself, named "Virtual EA". It shows the latest **Week plans** and is the only calendar the assistant writes to.
_Avoid_: primary calendar, his calendar

**Calendar event**:
The copy of one upcoming **Plan block** on the **Managed calendar**. Its id is derived from the block's id, and its text is only the label and the template's instructions.

**Publishing**:
Making the **Managed calendar** match the latest **Week plans**: adding, changing and removing upcoming **Calendar events**. **Elapsed** ones are never touched.
_Avoid_: export

**Sync status**:
Where one **Calendar event** stands: synced, pending, retrying (with a retry time) or lapsed (it started before Google accepted the change).

## Days and evidence

**Reflection**:
The narrative he gives each night, by text or voice, kept as a **Journal** entry.
_Avoid_: check-in

**Outcome**:
What actually happened to a **Plan block**: completed, partial, modified, substituted, skipped, interrupted or unconfirmed.

**Contribution**:
Progress toward a **Target**. _Expected_ is planned and never counted; _credited_ is confirmed by evidence.

**Observation**:
A statement linked to its evidence: a fact, a hypothesis or a rule he stated.
_Avoid_: preference, insight

**Next action**:
The single recommendation that ends a reply.
_Avoid_: options, menu
