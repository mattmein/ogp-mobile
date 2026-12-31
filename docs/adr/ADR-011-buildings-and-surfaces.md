# ADR-011: Buildings and surfaces of the cinema view

**Status:** accepted (owner's request, December 2026); cinema view now means levels 1 to 4 of ADR-012

**Context.** Beside the grown trees of the cinema view (ADR-010) the buildings looked like boxes: smooth
walls, a smooth roof, and every terrace, path and wall in one flat colour. The plan holds outline, height,
roof and fill pattern of a building, but no windows and no doors. The desktop's 3D view adds them by rules
of its own (its ADR-065).

**Decision.** The cinema view gets them, too. The plain view stays as it was, and the file is only read.

- *Doors and windows* (`facades.ts`) follow the desktop's rules: the door in the middle of the wall that faces
  the nearest path, a garage's towards the driveway, windows evenly spaced where the wall is long and high
  enough, large panes in dark frames under a flat roof. `tools/desktop_golden.py` writes where the desktop puts
  each of them (`facades.json`), and the tests compare. It is a guess, not a claim about the real house.
- *What things are made of* (`surfaces.ts`) comes from the plan: the fill pattern (roof tiles, gravel, pebbles,
  flagstone, slate, terracotta, brick, decking, mulch, …) or the style of a path or fence. House walls are
  rendered and sheds boarded, as on the desktop. A colour somebody chose stays; only without one does a
  pattern bring its own, so slate is grey and terracotta red.
- *Patterns are worked out by the graphics card,* from a place on the surface in centimetres that every corner
  carries. There are no pictures to load, and a plank is as wide on a small terrace as on a large one. A
  pattern too fine for the pixels fades out instead of flickering.
- *A compost bin* (`compost.ts`, added later at the owner's request) has single slats with gaps between them,
  nailed to posts, and is filled with dark compost that shows between the slats and from above. The desktop
  builds it the same way. The slats are weathered, each in a tone of its own, with grain and a knot here and
  there; a colour somebody chose tints them, and the compost stays dark. It is drawn on all levels, and takes
  500 to 1,400 triangles, by its size and shape. Round ones have upright boards.
- *Panes show sky and garden* by a simple gradient, not a real reflection.
- *Ridge tiles, gutters and downpipes* are real shapes. The desktop has no gutters; they are ours, on houses and
  garages with a pitched roof, and reach a hand's breadth past the eaves.
- *The view that fits the garden* now leaves room for the tops of buildings, in both looks: the roof of a high
  house was cut off.

**Consequences.**
- It costs little. For the family garden among the test plans ground and buildings now have 5,700 triangles,
  beside some 475,000 of plants, hedges and grass. A frame takes 6 to 8 % longer on a computer without a graphics card, so the patterns
  stay on slow devices, too. How it runs on a real phone has not been measured.
- The 3D part of the app grows from 179 to 185 kB compressed.
- Where the walls are too low for a door, as under the eaves of a low garage, there is none, as on the
  desktop.
- After a change to the desktop's facades, run `tools/desktop_golden.py` again.
- Windows where they really are would have to be entered somewhere first; that is not part of this.
