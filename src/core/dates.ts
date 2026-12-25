/** Calendar days as `YYYY-MM-DD` strings. Computed in UTC: no time zone or DST shifts a day. */
import type { IsoDate } from './types';

const DAY_MS = 86_400_000;
const toIso = (ms: number): IsoDate => new Date(ms).toISOString().slice(0, 10);

export const isoYear = (day: IsoDate): number => Number(day.slice(0, 4));

/** Whole days in `n` days, as Python's `timedelta(days=n).days`: it rounds to µs, then floors. */
export function wholeDays(n: number): number {
  const perDay = DAY_MS * 1000;
  return Math.floor(Math.round(n * perDay) / perDay);
}

export const addDays = (day: IsoDate, n: number): IsoDate =>
  toIso(Date.parse(`${day}T00:00:00Z`) + wholeDays(n) * DAY_MS);

export const addWeeks = (day: IsoDate, n: number): IsoDate => addDays(day, n * 7);

/** `month` is 1-12. */
export const monthStart = (year: number, month: number): IsoDate =>
  toIso(Date.UTC(year, month - 1, 1));
export const monthEnd = (year: number, month: number): IsoDate => toIso(Date.UTC(year, month, 0));

/** A stored `MM-DD` in `year`; null when no year has such a day. */
export function parseFrost(mmdd: string | null, year: number): IsoDate | null {
  const match = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(mmdd ?? '');
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  // 29 February rolls over to 1 March in a non-leap year; that is the desktop's rule, too.
  return exists || (month === 2 && day === 29) ? toIso(date.getTime()) : null;
}

/** The day on the wall calendar where the user is. */
export function todayIso(now: Date = new Date()): IsoDate {
  return toIso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}
