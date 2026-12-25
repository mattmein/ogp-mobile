# ADR-003: One plant carries the harvest of its crop in a bed

**Status:** accepted

**Context.** The desktop stores harvests per plant or per bed. A bed of 60 carrots is 60 plants in the
file, but a gardener picks "2 kg carrots". Asking which carrot is pointless on a phone; a key of our own
for "all carrots of the bed" would be dropped by the desktop's next save.

**Decision.** The harvest list shows one row per crop (species and label) and bed, and one row per tree. A
new entry goes to the plant of that row with the latest entry, else to its first one. The row lists
the entries of all its plants. "Whole bed" stores on the bed itself. Someone who does mean a certain plant
taps it in the plan.

**Consequences.** The desktop's harvest report adds up by species and year, so its totals are right. On the
canvas the desktop shows the history at one carrot instead of all of them.
