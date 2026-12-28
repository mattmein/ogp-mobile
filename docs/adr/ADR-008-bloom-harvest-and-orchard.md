# ADR-008: Times of bloom and harvest, and an area for fruit and nuts

**Status:** accepted (owner's request, December 2026)

**Context.** Trees and shrubs have no weeks counted from the frost, so the calendar had nothing to say about
them and only listed their names under "Ohne Termine". The desktop is getting periods for them (its
ADR-093): `bloom_periods` and `harvest_periods`, lists of `{"start": "MM-DD", "end": "MM-DD"}` at a plant
or its species. Most fruit trees also stand in no bed, so they could not be looked at alone.

**Decision.**

1. *Read, not entered.* The periods are set on the desktop. The app follows its rules: the plant counts
   before its species, an empty list means "none on purpose", a list with a mistake counts as not stated, a
   period may run over New Year. `src/core/seasons.ts` reads them, `core/calendar.ts` turns them into dates.
2. *A stated harvest replaces the one counted from the frost,* for that plant only. It is work with a box to
   tick, one for each period, under the desktop's id (`…:harvest@0615-0710:2027`).
3. *A bloom is only shown.* It has no box, is never late, and comes after the work. It is no work on the
   desktop either.
4. *Two apple trees may differ.* A line of the month names the varieties it is about, and a tap marks only
   those trees. The chart has a row for each set of periods, like the desktop's.
5. *What has no times is not in the calendar* (owner's request). There is no list of the missing any more, and
   no month is guessed. One note is left, because it can be acted on: a plant has weeks counted from
   the frost, but the plan has no frost date.
6. *"Obst & Nüsse" is an area like a bed* (`src/core/areas.ts`): trees and shrubs outside the beds that bear
   fruit or nuts. "Obstgehölze" would leave out the nuts. A plant belongs to it if it is a tree, or stands
   in the canopy, shrub or vine layer and is not annual, and if it has a stated harvest or is edible for its
   fruit or seeds. The object type alone does not do: the desktop also draws flax and tomatoes as shrubs.
   A hedge or an ornamental tree is not in it.
7. *3D follows the periods* for bloom, fruit and the first leaves, with the desktop's formulas.

**Consequences.**

- The app shows nothing for a tree until somebody has set its times on the desktop.
- The area is worked out, not stored. A tree with a wrong record is put right on the desktop.
- Own tasks cannot be given to the area, because the plan has no place for that; they still belong to a bed or to
  nothing.
- When one of several plants with different harvests is dug up, the desktop lists its harvest as late. The
  app does not.
- The fixtures were made with the desktop's code before its release. `tools/` needs a desktop with ADR-093, and has to
  be run once more against the released one.
