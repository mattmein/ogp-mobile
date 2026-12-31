# ADR-004: A plain 3D view with three.js

**Status:** accepted (owner's choice, December 2026); now the lowest level of detail: ADR-012

**Context.** The plan should also be seen in 3D, with the desktop's plant and tree forms easy to tell
apart. The desktop builds its 3D plants with Python and Qt Quick 3D, which cannot run in a browser, and
its finest models are far too heavy for a phone.

**Decision.** A "2D | 3D" switch in the *Plan* tab. The 3D view takes the same props as the flat one and
is drawn by three.js, the second runtime dependency next to Preact. It is a separate chunk that is loaded
when 3D is first chosen (about 170 kB compressed, three.js included); the service worker fetches it ahead,
so it works without a network. The device remembers the last choice at the switch.

- *What a plant looks like* comes from the desktop: `tools/plant_looks.py` runs the desktop's code and
  writes `src/data/looks.json` (form, crown, colours, seasons, heights). `looks.ts` and `heights.ts` port
  the lookup, the season and the height rules, and the tests compare them with the desktop's answers.
- *The models* are our own: 24 forms of flat-shaded triangles in `plants.ts`, built from the table. Each
  is stretched to the height and width in the plan.
- *Roofs* follow the desktop's rules (`roofs.ts`): gable, hip, mono-pitch and flat, with pitch, overhang
  and the automatic choice. `tools/desktop_golden.py` writes the heights of the desktop's own roofs, and
  the tests compare with them.
- *Glass is there to be looked into:* a greenhouse is a thin frame with clear panes. Neither can be
  tapped, only the frame throws a shadow, and in 2D the glass is faint.
- *Colours:* objects have the app's pastel tones until somebody gives them a colour on the desktop, which
  then counts in 2D and 3D. The file always holds a colour, so `core/colors.ts` compares it with the
  desktop's defaults (`src/data/colors.json`). As there, a house's colour is its roof, a shed's its walls,
  and a bed's its box.
- *The month* decides leaves, blossom, fruit and autumn colour (its 15th day). Plants with work to do
  stand on a plate in the colour of the task, the others are paler.
- *Battery:* a frame is drawn only after a change, the shadows are computed once per month, and plants
  of one kind share one instanced mesh.

**Consequences.**
- The app downloads about 170 kB more, once per version.
- Very slim plants are drawn a little wider than planned, or they would be a line on a phone.
- Fill patterns (brick, gravel, …) are not drawn, only their colour; the finer levels draw them (ADR-011).
- Plants show their full size: growth over the years and the sun's course stay on the desktop.
- After a change to the desktop's plants or heights, run `tools/plant_looks.py` again; after one to its
  roofs or default colours, `tools/desktop_golden.py`.
- A device without WebGL says so and keeps the 2D plan.
