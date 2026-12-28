# ADR-007: Tasks: ticking off, and own ones

**Status:** accepted (owner's request, December 2026)

**Context.** The calendar only said what the plan implies. The desktop also has a list of tasks: the work
from the calendar can be done or put off, and the gardener can add tasks (`manual_tasks`). What is done
stands in `task_states`, by the task's id, and once more in `task_completions` for older versions. When the
desktop opens a plan, everything in that old list counts as done.

**Decision.**

1. *The month is the list.* There is no further tab. Every line of the month, and of the dates behind the
   bars of the year, has a box to tick. Own tasks have a section of their own.
2. *The current month begins with what is late,* by the desktop's rule: work from the calendar for 14 days,
   own tasks until they are done. In spring this can be some twenty lines, so three of them are shown at
   first, and the others on request.
3. *An own task without a date* stands in the current month until it is done.
4. *Two books in `src/core/tasks.ts`.* Opening a task again removes it from both places, or the desktop
   would call it done again. In the queue and the ledger a tick is called `state:<task id>`, because an own
   task and its tick share one id in the plan.
5. *Nobody is asked about a tick.* A task that two people have ticked off is done, and the first day stays.
   Different texts of an own task are a conflict like any other.
6. *A tick is about the species, not the bed.* That is how the desktop counts. If more plants of the species
   stand elsewhere, a single bed says so.

**Consequences.**

- What is done stays in its month, struck through. The desktop hides it after a week.
- Putting off and dismissing is left to the desktop. The app shows what is put off with its date, lets it be
  ticked off, and leaves out what is dismissed.
- Tasks about the soil and warnings of frost are missing: they need soil rules and a weather forecast that
  the app does not have.
- An own task belongs to a bed or to nothing, and does not repeat. The desktop knows nothing else.
