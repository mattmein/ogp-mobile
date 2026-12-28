# ADR-005: One time axis to swipe, and the year as bars

**Status:** accepted (owner's request, December 2026)

**Context.** The app showed the twelve months of one calendar year and had arrows to change the year.
Crops that stand over the winter were cut in two at New Year. The desktop has a bar chart as well, which
also ends on 31 December.

**Decision.** All months lie on one line that is swiped sideways. The strip above the plan and the lists,
and the head of the bar chart, are the same component (`TimeAxis.tsx`).

- *Swiping* is the browser's own scrolling, no gesture code. Twelve months are in view. A rule and the
  number of the new year stand at every January. "Heute" leads back.
- *Choosing* a month stays a tap; swiping alone changes neither the list nor the plan.
- *Range:* last year to the year after next, and every year with own entries.
- *The chart* ("Monat | Jahr" in the calendar) has a row per species like the desktop's. It shows all kinds
  of work at once and does not cut a bar at New Year. Kinds that would cover each other get a lane of their
  own. A tap on a row lists the exact dates, a tap on a date shows the plants in the plan.
- *One thing at a time, on every screen.* Plan, calendar, harvest and journal are tabs on a tablet as well,
  each over the whole width (owner's request; the lists used to stand beside the plan there). Lists get as
  many columns as there is room for. From 840 px on the tabs stand in the top line.
- *Every bar carries the icon of its work.* Measured, the pastel tones alone are too close to each other:
  planting out and harvest are nearly the same for people with red-green blindness.

**Consequences.**
- A bar is at least as wide as its icon, about 18 days on a phone. Shorter work is drawn around its middle;
  the exact days are in the list that a tap opens.
- What a date means still comes from `core/calendar.ts` alone, so list, plan and chart cannot disagree.
