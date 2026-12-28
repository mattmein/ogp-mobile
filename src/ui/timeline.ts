/** The time axis and the bars of the year view, computed without any UI. */
import { ACTIVITY_KINDS } from '../core/calendar';
import { addDays, isoYear, parseFrost } from '../core/dates';
import { isDict, strictIsoDate } from '../core/plan';
import type { ActivityKind, IsoDate, Lang, PlanModel, Task, WorkKind } from '../core/types';
import { calendarRow } from './rows';

export interface Month {
  year: number;
  /** 1-12 */
  month: number;
}

/** So many months are on the screen at once; app.css divides the width by it (`--month`). */
export const MONTHS_IN_VIEW = 12;

/** Months since the year 0: one number line on which December and January are neighbours. */
export const monthIndex = ({ year, month }: Month): number => year * 12 + month - 1;
export const monthAt = (index: number): Month => ({
  year: Math.floor(index / 12),
  month: (((index % 12) + 12) % 12) + 1,
});

/** Whether a whole month is on the screen when the left edge stands at `edge`. */
export const isInView = (index: number, edge: number): boolean =>
  index >= edge - 0.1 && index + 1 <= edge + MONTHS_IN_VIEW + 0.1;

/** The start of a day on that line; every month is equally wide. */
export function positionOf(day: IsoDate): number {
  const [year, month, date] = [isoYear(day), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return monthIndex({ year, month }) + (date - 1) / days;
}

/** The years to swipe through: last year to the one after next, and every year with own entries. */
export function timelineYears(plan: PlanModel, today: IsoDate): number[] {
  const now = isoYear(today);
  const days: unknown[] = plan.succession.flatMap((entry) => [entry.start, entry.end]);
  days.push(...Object.values(plan.manualTasks).map((task) => isDict(task) && task.date));
  for (const history of Object.values(plan.harvestLogs)) {
    if (isDict(history) && Array.isArray(history.records)) {
      days.push(...history.records.map((record) => isDict(record) && record.date));
    }
  }
  for (const steps of Object.values(plan.propagationOverrides)) {
    for (const step of Object.values(steps ?? {})) days.push(step?.start, step?.end);
  }
  const years = days.flatMap((day) => {
    const valid = strictIsoDate(day);
    // A typing error like 0206 must not make a line of 1800 years.
    return valid && Math.abs(isoYear(valid) - now) <= 15 ? [isoYear(valid)] : [];
  });
  const first = Math.min(now - 1, ...years);
  const last = Math.max(now + 2, ...years);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** What is to do in each month, by its index; `ownDays` are those of the gardener's own tasks. */
export function kindsByMonth(tasks: Task[], ownDays: IsoDate[] = []): Map<number, WorkKind[]> {
  const months = new Map<number, Set<WorkKind>>();
  for (const { start, end, kind } of tasks) {
    for (let i = Math.floor(positionOf(start)); i <= Math.floor(positionOf(end)); i++) {
      months.set(i, (months.get(i) ?? new Set()).add(kind));
    }
  }
  for (const day of ownDays) {
    const i = Math.floor(positionOf(day));
    months.set(i, (months.get(i) ?? new Set()).add('own'));
  }
  const kinds: WorkKind[] = [...ACTIVITY_KINDS, 'own'];
  return new Map([...months].map(([i, own]) => [i, kinds.filter((kind) => own.has(kind))]));
}

export interface Bar {
  id: string;
  kind: ActivityKind;
  /** Middle and length in months. The length includes the last day. */
  middle: number;
  length: number;
  lane: number;
}
export interface BarRow {
  speciesKey: string;
  label: string;
  tasks: Task[];
  bars: Bar[];
  lanes: number;
}

/** A bar is never drawn shorter than its icon, which is this much of a month on a phone. */
const SHORTEST = 0.65;

/**
 * One row per species, by name, as on the desktop. Its bars are not cut at New Year, and bars that
 * would cover each other get a lane of their own: one per kind, so that every year looks the same.
 */
export function barRows(plan: PlanModel, tasks: Task[], lang: Lang): BarRow[] {
  const bySpecies = new Map<string, Task[]>();
  for (const task of tasks) {
    const own = bySpecies.get(task.speciesKey);
    if (own) own.push(task);
    else bySpecies.set(task.speciesKey, [task]);
  }
  return [...bySpecies]
    .map(([speciesKey, own]): BarRow => {
      const lanes: Bar[][] = [];
      const reach = (bar: Bar) => Math.max(bar.length, SHORTEST) / 2;
      const meets = (a: Bar, b: Bar) => Math.abs(a.middle - b.middle) < reach(a) + reach(b);
      const bars = ACTIVITY_KINDS.flatMap((kind) => {
        const same = own
          .filter((task) => task.kind === kind)
          .map(({ id, start, end }): Bar => {
            const from = positionOf(start);
            const length = positionOf(addDays(end, 1)) - from;
            return { id, kind, middle: from + length / 2, length, lane: 0 };
          });
        const free = lanes.findIndex((lane) => !lane.some((a) => same.some((b) => meets(a, b))));
        const lane = free < 0 ? lanes.length : free;
        lanes[lane] = [...(lanes[lane] ?? []), ...same];
        return same.map((bar) => ({ ...bar, lane }));
      });
      const named = own.find((task) => !task.bedId) ?? own[0];
      const label = named ? calendarRow(plan, named, lang, null).label : speciesKey;
      return { speciesKey, label, tasks: own, bars, lanes: lanes.length };
    })
    .sort((a, b) => a.label.localeCompare(b.label, lang));
}

/** The frost dates of the plan as they fall in one of these years. */
export function frostDays(plan: PlanModel, year: number): { last: IsoDate | null; first: IsoDate | null } {
  return { last: parseFrost(plan.lastFrost, year), first: parseFrost(plan.firstFrost, year) };
}
