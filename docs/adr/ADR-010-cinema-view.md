# ADR-010: A cinema view beside the plain 3D view

**Status:** accepted (owner's request, December 2026); the button, the plain view beside it and the rule of no
marks are replaced by ADR-012

**Context.** The plain 3D view (ADR-004) shows at a glance what is to be done, but it looks like a toy.
The owner asked for a finer picture, with branches and single leaves, and suggested a second mode to
switch to, as it needs more computing power.

**Decision.** A button *Kino* in the 3D view. The plain view stays the default; the device remembers the
choice.

- *One garden, two styles.* `style.ts` holds what differs: colours, materials, how many leaves and tufts of
  grass there may be, and how sharp the picture is. Plan, positions, heights, seasons and forms are the
  same, so both views show the same plants in the same measure. A colour given on the desktop counts here too.
- *Trees grow by themselves* (`foliage.ts`): points spread through the crown each pull at the nearest twig
  until one reaches them (space colonisation), then the wood gets its thickness from the twigs it carries.
  Leaves are two triangles each. No pictures and no model files are loaded.
- *No marks.* The plates in the colours of the tasks, and the paler plants around them, belong to the plain
  view. Tapping, single beds and the months work in both.
- *A finger meets the closed crown of the plain model,* not the air between two leaves.
- *It grows in short pieces* of about 8 ms with room for fingers in between, one plant model at a time; the old
  picture stays until the new one is ready. Models are kept from month to month as long as they fit.
- *It gives way by itself.* If half of twelve frames in a row had to wait for more than 45 ms, the garden is
  built again with fewer leaves, less grass and a coarser picture; there are two such steps. On a very slow
  device four frames are enough to tell. That holds until the app is closed.
- *Nothing moves in the wind.* A frame is still drawn only after a change, to spare the battery.

**Consequences.**
- It costs more. For the family garden among the test plans: 43,000 → 479,000 triangles, 2.5 → 22 MB of
  shapes, and about 0.06 → 0.9 s to build plants and ground on the development machine; the largest test plan
  has 667,000 triangles. The next month is quicker, as evergreens and vegetables are kept.
- The 3D part of the app grows from 170 to 176 kB compressed.
- One big tree is one piece of work, so the app can still stutter briefly while a garden with big trees grows.
- Bends in paths and hedges are now joined without a gap, in both views.
- How smooth it is on a real phone has not been measured, only on a computer without a graphics card.
