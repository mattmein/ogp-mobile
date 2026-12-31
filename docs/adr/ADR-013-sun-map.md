# ADR-013: Hours of sun as a layer of the 2D plan

**Status:** accepted (owner's request, December 2026)

**Context.** The desktop colours the plan by how many hours of sun every spot gets on a day. The owner wants
that on the phone, month by month, with areas like the heights on a hiking map; with steps of two hours above
eight hours as well, where the desktop stops at "8+"; and with trees that are bare in winter.

**Decision.** A sun button beside *2D | 3D* puts the map under the 2D plan. `src/sun/` works it out on the
device, and is only loaded when it is wanted.

- *The desktop's rules* (`core/solar.py`, `core/shade_aggregation.py`, `sun_shadow_controller.py`): the same
  position of the sun, a look every 15 minutes, cells of 10 cm, and only things whose height the plan knows
  cast a shadow. `tools/desktop_golden.py` writes the desktop's hours for ten plans, and the tests compare.
  On average the two are less than ten minutes apart; larger gaps are at the edges of shadows.
- *The 15th of the month,* as in the 3D view. The desktop shows the same with its plan date set to that day.
- *Shadows are added up, not painted.* An outline adds its weight where it begins in a row of cells and takes
  it off where it ends; one walk over the row then tells what lies over every cell. This needs no canvas, so
  it runs in the unit tests, and takes 20 to 180 ms for a plan on a desktop computer. It gives way to the
  screen every 10 ms, so there is no worker. A month is kept as long as the plan stays as it is.
- *Things with gaps* let a share of the sun through. The desktop works it out from their slats for every
  sun; the app does so for fences, and has one average each for greenhouse, pergola, trellis and the like.
- *Raised beds and pots* show the sun on their soil, not that on the ground below them. The desktop does so
  for its estimate for a plant, but not on its map.
- *Bare trees let half of the sun through,* where the desktop's crowns are always solid. Measured: 0.47 for a
  [bare horse chestnut](https://doaj.org/article/349aaa29082d4295a4cc4c26a0c9705b) and about 0.6 for a
  [sugar maple](https://research.fs.usda.gov/treesearch/34772). In spring and autumn it follows the leaves of
  the 3D view, and what is evergreen stays dense. So the app shows more sun in winter than the desktop does.
- *Areas* are made by marching squares after the desktop's smoothing, each on top of the one with less sun.
  Islands below a tenth of a square metre are left out. Colours go from blue over green and yellow to orange
  from twelve hours on; the numbers on the lines tell the same without colours.
- *While the map is on,* surfaces such as lawn and paving are outlines, and what is due is not coloured: it
  could not be told apart. The month's work is in the calendar.

**Limits.** Clear sky and level ground, as on the desktop. A house next door only counts if it is in the plan.
Without a location in the plan there is no map, and the app says so.
