# ogp-mobile: rules for coding agents

Slim PWA that reads `.ogp` plans of [Open Garden Planner](https://github.com/cofade/open-garden-planner)
("the desktop"). Read-only layout; it writes harvests, pests and diseases, journal notes with their pins,
own tasks, and what is done. User-facing texts in German and English, code and comments in English.
`README.md` is German, `README.en.md` the same in English: change both together.

## Commands

```bash
npm ci
npm test            # vitest
npm run build       # tsc + vite, writes dist/ and dist/sw.js
npm run e2e         # Playwright against the built app (build first)
node tools/icons.mjs                      # PNG icons from public/icon.svg
python tools/desktop_golden.py <desktop>  # test fixtures from the real desktop code (with its ADR-093)
python tools/plant_looks.py <desktop>     # plant table of the 3D view, and its fixtures
```

## Rules that must hold

1. **Lossless.** Never write a plan through `JSON.stringify`. All writing goes through
   `src/core/changes.ts`: it changes only `harvest_logs`, `pest_disease_logs`, `garden_journal_notes` with
   the `journal_pin` objects, `manual_tasks`, and `task_states` with its older copy `task_completions`
   (ADR-007). It keeps unknown keys, number spelling and the version. `metadata.modified` stays as it is:
   the sync tells desktop saves apart by it. No keys of our own: the desktop drops what it does not know.
2. **Never write "our copy".** A change is an `Op` that is replayed on the newest file. It leaves the queue
   only when the cloud text shows it (`src/cloud/sync.ts`, ADR-002). A photo never holds an entry back (ADR-006).
3. **The desktop decides what a date or a species means.** `src/core/calendar.ts` follows
   `services/task_generator.py`; tests compare with golden data written by the desktop's own code. After
   a desktop change regenerate the fixtures, do not edit them by hand.
4. A file newer than `MAX_VERSION` is shown, never written.
5. The token stays on the device for its hour, and is never logged or shown (ADR-009). No secret in the
   repository, no telemetry, no other server than Google's.
6. Every visible text goes into `src/i18n.ts`, in both languages (a missing key does not compile).
7. Runtime dependencies: Preact, and three.js for `src/view3d/` only. A new one needs an ADR in `docs/adr/`.
   `src/view3d/` (ADR-004) and `src/sun/` (ADR-013) are loaded on demand: never import them statically from
   elsewhere, types aside. The sun map shares `looks`, `heights` and `roofs`, so these must do without `three`.
8. Work on a feature branch, end with a draft PR; never commit to `main`.

## Not wanted

- No good or bad neighbours (companion planting) and no crop rotation: no hints, no warnings, no data for
  them, and do not suggest them again. The owner's decision (December 2026): the app is for small mixed
  beds that get compost and mulch every year.

## Layout

| Path | What |
| --- | --- |
| `src/core/` | plan model, calendar, geometry, lossless JSON; `changes.ts` replays entries with one "book" per kind: `harvest`, `troubles`, `notes`, `tasks` (two). No UI, no I/O. |
| `src/cloud/` | Google sign-in, picker, Drive client, sync; `photos.ts`: photos and their folders (ADR-006) |
| `src/store/` | IndexedDB, and `session.ts`: one open plan with its queue; `ledger.ts`: what this device has written; `settings.ts`: its small choices (language, unit, views) |
| `src/ui/` | Preact components; `rows.ts` holds what the lists show, `details.ts` what the page of a plant shows, `journal.ts` pests, diseases and notes, `tasks.ts` the tasks of a month (ADR-007), `timeline.ts` the time axis and the bars (ADR-005) |
| `src/view3d/` | 3D view: `looks`/`heights`/`roofs` (desktop rules), `plants`/`garden` (models), `style` (levels of detail), `tuner` (picks the level for this device, ADR-012), `foliage` (branches and leaves, ADR-010), `facades`/`surfaces` (doors, windows and patterns, ADR-011), `stage` (three.js) |
| `src/sun/` | hours of sun in 2D (ADR-013): `position` (the sun), `casters` (what casts a shadow), `hours` (shadows on a grid), `bands` (areas and lines), `map` (all of it for a month) |
| `src/data/looks.json` | written by `tools/plant_looks.py`; never edit by hand |
| `src/data/colors.json`, `names.json` | written by `tools/desktop_golden.py`; never edit by hand |
| `src/sw.js` | service worker, completed by `vite.config.ts` |
| `tests/`, `e2e/` | unit tests with desktop fixtures; browser tests |
