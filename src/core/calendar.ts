/** What has to be done when: the desktop's services/task_generator for dated garden work. */
import { addDays, isoYear, monthEnd, monthStart, parseFrost, wholeDays } from './dates';
import { type Area, isIn } from './areas';
import { strictIsoDate } from './plan';
import { timesBetween, tokenOf } from './seasons';
import type { ActivityKind, IsoDate, Period, Plant, PlanModel, SpeciesCalendar, Task } from './types';

const ORDER: Record<ActivityKind, number> = {
  indoor_sow: 0,
  direct_sow: 1,
  prick_out: 2,
  harden_off: 3,
  transplant: 4,
  harvest: 5,
  succession_sow: 6,
  succession_clear: 7,
  bloom: 8,
};
/** Everything a calendar shows, in this order: what is only to be seen comes after the work. */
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
  bloom: Period[] | null;
  harvest: Period[] | null;
}

/** The desktop reads its scene topmost first; a file is written bottom to top. */
function plantRows(plan: PlanModel, area: Area): Row[] {
  const rows: Row[] = [];
  for (const plant of plan.plants) {
    const { speciesKey: key, calendar, removed, bloom, harvest } = plant;
    if (calendar && key !== '_unknown' && isIn(area, plant)) {
      rows.push({ key, calendar, removed, bloom, harvest });
    }
  }
  return rows.reverse();
}

/** One entry per key: its first row, and the day the LAST of its plants goes (null: one stays). */
function jointly<R extends Pick<Row, 'key' | 'removed'>>(rows: R[]): Map<string, R> {
  const joint = new Map<string, R>();
  for (const row of rows) {
    const known = joint.get(row.key);
    if (!known) joint.set(row.key, { ...row });
    else if (!known.removed || !row.removed) known.removed = null;
    else if (row.removed > known.removed) known.removed = row.removed;
  }
  return joint;
}

/** Up to the day before the plants go; null when they do not live to see it. */
export function untilRemoved<D extends { start: IsoDate; end: IsoDate }>(
  days: D,
  removed: IsoDate | null,
): D | null {
  if (!removed || days.end < removed) return days;
  return days.start < removed ? { ...days, end: addDays(removed, -1) } : null;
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
  for (const row of rows) widen(row.calendar, frostSpans(row));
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

/** A harvest the plant states itself replaces the one counted from the frost. */
const frostSpans = ({ calendar, harvest }: Pick<Row, 'calendar' | 'harvest'>): Span[] =>
  calendarSpans(calendar).filter(({ kind }) => kind !== 'harvest' || !harvest);

/** The calendar and propagation tasks of one frost year, one per id. */
function frostTasks(plan: PlanModel, rows: Row[], species: Map<string, Row>, year: number): Task[] {
  const harvested = jointly(rows.filter((row) => !row.harvest));
  const frost = {
    last_frost: parseFrost(plan.lastFrost, year),
    first_frost: parseFrost(plan.firstFrost, year),
  };
  const tasks = new Map<string, Task>();
  const add = (source: Task['source'], { key, calendar }: Row, span: Span) => {
    const { kind } = span;
    const base = frost[calendar.anchor];
    if (!base) return;
    const own = source === 'propagation' ? overrideOf(plan, key, kind) : null;
    // An overridden step is an absolute date: it belongs to its own year, not the frost's.
    const id = `${key}:${kind}:${own ? isoYear(own.start) : year}`;
    if (tasks.has(id)) return; // before the date work: 200 plants are 20 species
    const start = own?.start ?? addDays(base, span.start);
    const end = own?.end ?? addDays(base, span.end);
    const last = (kind === 'harvest' ? harvested : species).get(key);
    const days = untilRemoved({ start, end }, last?.removed ?? null);
    if (days) tasks.set(id, { id, source, kind, speciesKey: key, ...days, bedId: null });
  };
  for (const row of rows) {
    for (const span of frostSpans(row)) add('calendar', row, span);
  }
  for (const row of species.values()) {
    for (const span of propagationSpans(row.calendar)) add('propagation', row, span);
  }
  return [...tasks.values()];
}

/**
 * What the plants state as days of the year: one entry for all of a species that share a period.
 * For the harvest it is the desktop's generate_season_harvest_tasks; a bloom is never a task.
 */
function periodTasks(kind: 'bloom' | 'harvest', rows: Row[], from: IsoDate, to: IsoDate): Task[] {
  const stated = rows.flatMap(({ key, removed, [kind]: periods }) =>
    (periods ?? []).map((period) => ({
      key: `${key}:${kind}@${tokenOf(period)}`,
      speciesKey: key,
      removed,
      period,
    })),
  );
  return [...jointly(stated).values()].flatMap(({ key, speciesKey, removed, period }) =>
    timesBetween([period], from, to).flatMap((time): Task[] => {
      const days = untilRemoved({ start: time.start, end: time.end }, removed);
      const source = kind === 'bloom' ? kind : 'calendar';
      const id = `${key}:${isoYear(time.start)}`;
      return days ? [{ id, source, kind, speciesKey, ...days, bedId: null, period }] : [];
    }),
  );
}

function successionTasks(plan: PlanModel, area: Area): Task[] {
  return plan.succession
    .filter((entry) => !area || entry.bedId === area)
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

/** Desktop: generate_for_date_window. All work that touches `from`..`to` (both inclusive). */
export function tasksBetween(plan: PlanModel, from: IsoDate, to: IsoDate, area: Area = null): Task[] {
  if (from > to) throw new RangeError('from must not be after to');
  const rows = plantRows(plan, area);
  const species = jointly(rows);
  const others = [...successionTasks(plan, area), ...periodTasks('harvest', rows, from, to)];
  const tasks = new Map<string, Task>();
  for (const year of anchorYears(plan, rows, species, from, to)) {
    for (const task of [...frostTasks(plan, rows, species, year), ...others]) {
      if (overlaps(task, from, to) && !tasks.has(task.id)) tasks.set(task.id, task);
    }
  }
  return [...tasks.values()];
}

/** The work, and what is in bloom. */
export const datesBetween = (plan: PlanModel, from: IsoDate, to: IsoDate, area: Area = null): Task[] => [
  ...tasksBetween(plan, from, to, area),
  ...periodTasks('bloom', plantRows(plan, area), from, to).filter((time) => overlaps(time, from, to)),
];

/** Whether it is about this plant: two apple trees need not ripen together. */
export function concerns({ bedId, speciesKey, kind, period }: Task, plant: Plant): boolean {
  if (bedId || !plant.calendar || plant.speciesKey !== speciesKey) return false;
  if (kind !== 'harvest' && kind !== 'bloom') return true;
  const own = plant[kind];
  return period ? !!own?.some((other) => tokenOf(other) === tokenOf(period)) : !own;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const forDisplay = (tasks: Task[]): Task[] =>
  tasks.sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      compare(a.start, b.start) ||
      compare(a.speciesKey, b.speciesKey),
  );

export function tasksForYear(plan: PlanModel, year: number, area: Area = null): Task[] {
  return forDisplay(tasksBetween(plan, monthStart(year, 1), monthEnd(year, 12), area));
}

/** `month` is 1-12. */
export function tasksInMonth(tasks: Task[], year: number, month: number): Task[] {
  const from = monthStart(year, month);
  const to = monthEnd(year, month);
  return forDisplay(tasks.filter((task) => overlaps(task, from, to)));
}

/** False: nothing that is counted from the frost can be dated (desktop: "no location set"). */
export function hasFrostDates(plan: PlanModel): boolean {
  return [plan.lastFrost, plan.firstFrost].some((mmdd) => parseFrost(mmdd, 2000) !== null);
}

/** Whether dates of this plant are counted from a frost date that the plan does not have. */
export function lacksFrost(plan: PlanModel, { speciesKey, calendar, harvest }: Plant): boolean {
  if (!calendar || speciesKey === '_unknown') return false;
  const frost = calendar.anchor === 'last_frost' ? plan.lastFrost : plan.firstFrost;
  const spans = [...frostSpans({ calendar, harvest }), ...propagationSpans(calendar)];
  return spans.length > 0 && parseFrost(frost, 2000) === null;
}

/** Plant id → what it needs in `tasks`. Plants with nothing to do are left out. */
export function kindsByPlant(plan: PlanModel, tasks: Task[]): Map<string, ActivityKind[]> {
  const result = new Map<string, ActivityKind[]>();
  for (const plant of plan.plants) {
    const own = new Set(tasks.filter((task) => concerns(task, plant)).map(({ kind }) => kind));
    if (own.size) result.set(plant.id, ACTIVITY_KINDS.filter((kind) => own.has(kind)));
  }
  return result;
}
