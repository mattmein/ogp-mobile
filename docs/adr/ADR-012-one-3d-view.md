# ADR-012: One 3D view that suits the device

**Status:** accepted (owner's request, December 2026); replaces the button and the two looks of ADR-010

**Context.** Beside the plain 3D view stood a finer one, called *Kino*, behind a button. Whoever has a good
device had to find the button first; an old phone started with everything and jerked until the app gave way,
each time it was opened; and a strong tablet got no more than a phone.

**Decision.** There is one 3D view with five levels of detail, and no button. The app finds the level.

| Level | Look | Leaves, tufts of grass at most | Load |
| --- | --- | --- | --- |
| 0 | the plain model of ADR-004 | none | 1 |
| 1 | the fine garden of ADR-010 and ADR-011 | 60,000 and 4,000 | 3.5 |
| 2 | the same | 130,000 and 12,000 | 5.5 |
| 3 | the same | 260,000 and 24,000 | 8 |
| 4 | twice as many and smaller leaves, sharper shadows | 520,000 and 60,000 | 14 |

- *It measures, as browsers do not tell what device it is.* Safari names neither the model nor the graphics
  chip. Once the garden is there, the app draws a few pictures, waits for each, and takes the quickest
  (`Stage.time`). `tuner.ts` turns that into a level: more than 30 ms is too slow, and a higher level is only
  tried if it should stay below 14 ms. *Load* is how much more there is to draw than on level 0, estimated
  from the triangles and pixels of the test plans.
- *The first visit starts in the middle,* on level 2, so neither an old phone nor a new tablet is far off.
- *No to and fro.* After a step down, no higher level is tried for a week, also not at the next visit.
  Nor does a view that is fine change while somebody looks at it: the app measures once after it was opened.
- *It still gives way under a finger* when frames wait too long (ADR-010), now one level at a time.
- *The device remembers the level* (`ogp-mobile.detail` in the browser's own storage). Until a level has been
  drawn, a lower one is noted: should the page run out of memory, the next visit begins with less.
- *Coarser only while it moves.* Where a picture takes longer than 11 ms, it has fewer pixels while the view
  turns, and all of them again at rest. So a slow device no longer has a blurred garden all the time.
  The view swings out for the same time everywhere, not for the same number of pictures, or a slow device
  would come to rest late.
- *Work to do is marked on every level,* since there is no plain view to switch to: on the fine levels by a ring
  around big plants and a plate under small ones. Only level 0 also pales the other plants.
- *One place to look from,* so a change of level does not move the view.

**Not done:** coarser models for what is far away. A garden is small, most of it is about equally far, and each
plant would be needed in several versions.

**Consequences.**
- On the first visit the garden may grow twice within a few seconds, before the level is found.
- Level 4 draws up to 1.2 million triangles for the largest test plan and 730,000 for the family garden, whose
  shapes take 35 MB; level 0 draws 43,000 there.
- The limits are estimates. On a computer without a graphics card the levels were seen to differ, and the tests
  pretend slow and quick devices; no real phone or tablet has been measured.
