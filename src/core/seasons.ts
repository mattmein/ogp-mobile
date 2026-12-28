/** Bloom and harvest as days of the year (desktop: models/season_periods, core/season_windows). */
import { addDays, isoYear, parseFrost } from './dates';
import type { IsoDate, Period } from './types';

const MAX_PERIODS = 6;
/** The desktop checks the days in a leap year, so that 29 February is one like any other. */
const CHECK_YEAR = 2000;

/** Desktop: read_periods. Null: nothing is stated, or it cannot be read. Empty: there is none. */
export function readPeriods(raw: unknown): Period[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_PERIODS) return null;
  const taken = new Set<IsoDate>();
  const periods: Period[] = [];
  for (const entry of raw) {
    const { start, end, ...others } = Object(entry) as Record<string, unknown>;
    const [first, last] = [checkedDay(start), checkedDay(end)];
    if (!first || !last || Object.keys(others).length) return null;
    // Two periods may not share a day.
    for (let day = first; ; day = day.endsWith('12-31') ? `${CHECK_YEAR}-01-01` : addDays(day, 1)) {
      if (taken.has(day)) return null;
      taken.add(day);
      if (day === last) break;
    }
    periods.push({ start: first.slice(5), end: last.slice(5) });
  }
  return periods.sort((a, b) => (a.start < b.start ? -1 : 1));
}
const checkedDay = (value: unknown): IsoDate | null =>
  typeof value === 'string' && /^\d{2}-\d{2}$/.test(value) ? parseFrost(value, CHECK_YEAR) : null;

/** `0615-0710`, as in the ids of the desktop's tasks. */
export const tokenOf = ({ start, end }: Period): string => `${start}-${end}`.replace(/(\d\d)-(\d\d)/g, '$1$2');

export const fromToken = (token: string): Period => {
  const [start = '', end = ''] = token.split('-').map((day) => `${day.slice(0, 2)}-${day.slice(2)}`);
  return { start, end };
};

/** The period that starts in `year`; one over New Year ends in the next. */
export function daysOf({ start, end }: Period, year: number): { start: IsoDate; end: IsoDate } {
  // 29 February is 1 March in other years; every other day exists in all of them.
  const day = (mmdd: string, of: number) => parseFrost(mmdd, of) ?? '';
  return { start: day(start, year), end: day(end, end < start ? year + 1 : year) };
}

/** Desktop: windows_between. Every time a period touches `from`..`to`, in full, by date. */
export function timesBetween(
  periods: Period[],
  from: IsoDate,
  to: IsoDate,
): { period: Period; start: IsoDate; end: IsoDate }[] {
  const times = [];
  for (const period of periods) {
    for (let year = isoYear(from) - 1; year <= isoYear(to); year++) {
      const days = daysOf(period, year);
      if (days.start <= to && days.end >= from) times.push({ period, ...days });
    }
  }
  return times.sort((a, b) => (a.start < b.start ? -1 : 1));
}
