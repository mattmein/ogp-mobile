/** What has to be done when: the desktop's services/task_generator for dated garden work. */
import { addDays, isoYear, monthEnd, monthStart, parseFrost, wholeDays } from './dates';
import { strictIsoDate } from './plan';
import type { ActivityKind, IsoDate, Plant, PlanModel, SpeciesCalendar, Task } from './types';

const ORDER: Record<ActivityKind, number> = {
  indoor_sow: 0,
  direct_sow: 1,
  prick_out: 2,
  harden_off: 3,
  transplant: 4,
  harvest: 5,
  succession_sow: 6,
  succession_clear: 7,
};
/** Every kind of work in the order the app shows it. */
export const ACTIVITY_KINDS = Object.keys(ORDER) as ActivityKind[];

/** One window, in days from the frost date it is measured from. */
interface Span {
  kind: ActivityKind;
  start: number;
  end: number;
}

const weeks = (n: number): number => wholeDays(n * 7);

/** Desktop: core/calendar_windows.calendar_windows. A window needs both ends. */
function calendarSpans(c: SpeciesCalendar): Span[] {
  const windows: [ActivityKind, number | null, number | null][] = [
    ['indoor_sow', c.indoor_sow_start, c.indoor_sow_end],
    ['direct_sow', c.direct_sow_start, c.direct_sow_end],
    ['transplant', c.transplant_start, c.transplant_end],
    ['harvest', c.harvest_start, c.harvest_end],
  ];
  return windows.flatMap(([kind, start, end]) =>
    start === null || end === null ? [] : [{ kind, start: weeks(start), end: weeks(end) }],
  );
}

/**
 * Desktop: build_propagation_plans + compute_propagation_plan, without the overrides.
 * Seed packets (in the desktop's own data folder) only move germination, which is no task.
 */
function propagationSpans(c: SpeciesCalendar): Span[] {
  if (c.indoor_sow_start === null || c.transplant_start === null) return [];
  const prickOut = weeks(c.indoor_sow_start) + wholeDays(c.prick_out_after_days ?? 21);
  const transplant = weeks(c.transplant_start);
  return [
    { kind: 'prick_out', start: prickOut, end: prickOut },
    { kind: 'harden_off', start: transplant - wholeDays(c.harden_off_days ?? 10), end: transplant },
  ];
}

interface Row {
  key: string;
  calendar: SpeciesCalendar;
  removed: IsoDate | null;
}

const inScope = (bedId: string | null | undefined, itemBedId: string | null): boolean =>
  bedId == null || bedId === itemBedId;

/** The desktop reads its scene topmost first; a file is written bottom to top. */
function plantRows(plan: PlanModel, bedId?: string | null): Row[] {
  const rows: Row[] = [];
  for (const { speciesKey: key, calendar, removed, bedId: itemBedId } of plan.plants) {
    if (calendar && key !== '_unknown' && inScope(bedId, itemBedId)) {
      rows.push({ key, calendar, removed });
    }
  }
  return rows.reverse();
}

/** One entry per species: its first row, and the day its LAST instance goes (null: one stays). */
function speciesOf(rows: Row[]): Map<string, Row> {
  const species = new Map<string, Row>();
  for (const row of rows) {
    const known = species.get(row.key);
    if (!known) species.set(row.key, { ...row });
    else if (!known.removed || !row.removed) known.removed = null;
    else if (row.removed > known.removed) known.removed = row.removed;
  }
  return species;
}

/** Desktop: frost_anchor_years. Garlic is sown before its frost, asparagus cut two years after. */
function anchorYears(
  plan: PlanModel,
  rows: Row[],
  species: Map<string, Row>,
  from: IsoDate,
  to: IsoDate,
): number[] {
  const year = isoYear(from);
  const has = {
    last_frost: parseFrost(plan.lastFrost, year) !== null,
    first_frost: parseFrost(plan.firstFrost, year) !== null,
  };
  let earliest = 0;
  let latest = 0;
  const widen = (calendar: SpeciesCalendar, spans: Span[]) => {
    if (!has[calendar.anchor]) return;
    for (const { start, end } of spans) {
      earliest = Math.min(earliest, start, end);
      latest = Math.max(latest, start, end);
    }
  };
  for (const { calendar } of rows) widen(calendar, calendarSpans(calendar));
  for (const { calendar } of species.values()) widen(calendar, propagationSpans(calendar));
  const first = isoYear(addDays(from, -latest));
  const last = isoYear(addDays(to, -earliest));
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** An override the desktop accepts: two real days, not inverted. */
function overrideOf(plan: PlanModel, key: string, step: ActivityKind) {
  const raw = plan.propagationOverrides[key]?.[step];
  const start = strictIsoDate(raw?.start);
  const end = strictIsoDate(raw?.end);
  return start && end && start <= end ? { start, end } : null;
}

/** The calendar and propagation tasks of one frost year, one per id. */
function frostTasks(plan: PlanModel, rows: Row[], species: Map<string, Row>, year: number): Task[] {
  const frost = {
    last_frost: parseFrost(plan.lastFrost, year),
    first_frost: parseFrost(plan.firstFrost, year),
  };
  const tasks = new Map<string, Task>();
  const add = (source: Task['source'], { key, calendar }: Row, { kind, ...days }: Span) => {
    const base = frost[calendar.anchor];
    if (!base) return;
    const own = source === 'propagation' ? overrideOf(plan, key, kind) : null;
    // An overridden step is an absolute date: it belongs to its own year, not the frost's.
    const id = `${key}:${kind}:${own ? isoYear(own.start) : year}`;
    if (tasks.has(id)) return; // before the date work: 200 plants are 20 species
    const start = own?.start ?? addDays(base, days.start);
    let end = own?.end ?? addDays(base, days.end);
    const removed = species.get(key)?.removed;
    if (removed && start >= removed) return;
    if (removed && end >= removed) end = addDays(removed, -1);
    tasks.set(id, { id, source, kind, speciesKey: key, start, end, bedId: null });
  };
  for (const row of rows) {
    for (const span of calendarSpans(row.calendar)) add('calendar', row, span);
  }
  for (const row of species.values()) {
    for (const span of propagationSpans(row.calendar)) add('propagation', row, span);
  }
  return [...tasks.values()];
}

function successionTasks(plan: PlanModel, bedId?: string | null): Task[] {
  return plan.succession
    .filter((entry) => inScope(bedId, entry.bedId))
    .flatMap((entry) => {
      const task = (action: 'sow' | 'clear', value: string): Task[] => {
        const day = strictIsoDate(value);
        if (!day) return [];
        return [
          {
            id: `succession:${action}:${entry.bedId}:${entry.id}`,
            source: 'succession',
            kind: `succession_${action}`,
            speciesKey: entry.speciesKey,
            start: day,
            end: day,
            bedId: entry.bedId,
            name: entry.commonName,
          },
        ];
      };
      return [...task('sow', entry.start), ...task('clear', entry.end)];
    });
}

const overlaps = (task: Task, from: IsoDate, to: IsoDate): boolean =>
  task.end >= from && task.start <= to;

/**
 * Desktop: generate_for_date_window. Everything that touches `from`..`to` (both inclusive),
 * for one bed or, without `bedId`, the whole garden.
 */
export function tasksBetween(
  plan: PlanModel,
  from: IsoDate,
  to: IsoDate,
  bedId?: string | null,
): Task[] {
  if (from > to) throw new RangeError('from must not be after to');
  const rows = plantRows(plan, bedId);
  const species = speciesOf(rows);
  const succession = successionTasks(plan, bedId);
  const tasks = new Map<string, Task>();
  for (const year of anchorYears(plan, rows, species, from, to)) {
    for (const task of [...frostTasks(plan, rows, species, year), ...succession]) {
      if (overlaps(task, from, to) && !tasks.has(task.id)) tasks.set(task.id, task);
    }
  }
  return [...tasks.values()];
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const forDisplay = (tasks: Task[]): Task[] =>
  tasks.sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      compare(a.start, b.start) ||
      compare(a.speciesKey, b.speciesKey),
  );

export function tasksForYear(plan: PlanModel, year: number, bedId?: string | null): Task[] {
  return forDisplay(tasksBetween(plan, monthStart(year, 1), monthEnd(year, 12), bedId));
}

/** `month` is 1-12. */
export function tasksInMonth(tasks: Task[], year: number, month: number): Task[] {
  const from = monthStart(year, month);
  const to = monthEnd(year, month);
  return forDisplay(tasks.filter((task) => overlaps(task, from, to)));
}

/** False: no sowing or harvest window can be dated (desktop: "no location set"). */
export function hasFrostDates(plan: PlanModel): boolean {
  return [plan.lastFrost, plan.firstFrost].some((mmdd) => parseFrost(mmdd, 2000) !== null);
}

/** One plant for each species whose record has no window at all, in file order. */
export function plantsWithoutCalendar(plan: PlanModel, bedId?: string | null): Plant[] {
  const bySpecies = new Map<string, { plant: Plant; hasWindow: boolean }>();
  for (const plant of plan.plants) {
    if (!inScope(bedId, plant.bedId)) continue;
    const { speciesKey, calendar } = plant;
    const unknown = speciesKey === '_unknown';
    // Plants without a record share the key `_unknown`; tell them apart by what they are called.
    const key = unknown ? `?${plant.commonName || plant.name || plant.objectType}` : speciesKey;
    const hasWindow =
      !unknown &&
      calendar !== null &&
      calendarSpans(calendar).length + propagationSpans(calendar).length > 0;
    const known = bySpecies.get(key);
    if (!known) bySpecies.set(key, { plant, hasWindow });
    else known.hasWindow ||= hasWindow;
  }
  return [...bySpecies.values()].filter((s) => !s.hasWindow).map((s) => s.plant);
}

/** Plant id → what its species needs in `tasks`. Plants with nothing to do are left out. */
export function kindsByPlant(plan: PlanModel, tasks: Task[]): Map<string, ActivityKind[]> {
  const kinds = new Map<string, Set<ActivityKind>>();
  for (const { source, speciesKey, kind } of tasks) {
    if (source === 'succession') continue; // belongs to a bed, not to a plant in the plan
    const known = kinds.get(speciesKey);
    if (known) known.add(kind);
    else kinds.set(speciesKey, new Set([kind]));
  }
  const result = new Map<string, ActivityKind[]>();
  for (const { id, speciesKey } of plan.plants) {
    const own = kinds.get(speciesKey);
    if (own) result.set(id, ACTIVITY_KINDS.filter((kind) => own.has(kind)));
  }
  return result;
}
