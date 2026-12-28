import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_KINDS, datesBetween, tasksForYear, tasksInMonth } from '../src/core/calendar';
import { parsePlan } from '../src/core/plan';
import type { ActivityKind, IsoDate, Task } from '../src/core/types';
import {
  barRows,
  isInView,
  kindsByMonth,
  monthAt,
  monthIndex,
  positionOf,
  timelineYears,
} from '../src/ui/timeline';

const DIR = 'tests/fixtures/plans';
const read = (name: string) => readFileSync(`${DIR}/${name}`, 'utf8');
const plans = readdirSync(DIR).filter((name) => name.endsWith('.ogp'));
const plan = parsePlan(read('allotment.de.ogp'));
const today = '2026-12-28';

const task = (kind: ActivityKind, start: IsoDate, end: IsoDate, speciesKey = 'x'): Task => ({
  id: `${speciesKey}:${kind}:${start}`,
  source: 'calendar',
  kind,
  speciesKey,
  start,
  end,
  bedId: null,
});

describe('the line of months', () => {
  it('puts January next to December', () => {
    const december = monthIndex({ year: 2026, month: 12 });
    expect(monthAt(december)).toEqual({ year: 2026, month: 12 });
    expect(monthAt(december + 1)).toEqual({ year: 2027, month: 1 });
  });

  it('places days inside their month', () => {
    const january = monthIndex({ year: 2027, month: 1 });
    expect(positionOf('2027-01-01')).toBe(january);
    expect(positionOf('2026-12-31')).toBeCloseTo(january - 1 / 31);
    expect(positionOf('2028-02-15')).toBeCloseTo(january + 13 + 14 / 29);
  });

  it('knows which months are on the screen', () => {
    expect([99, 100, 111, 112].map((index) => isInView(index, 100))).toEqual([false, true, true, false]);
    expect(isInView(100, 100.5)).toBe(false);
  });

  it('spans last year to the one after next, and every year with own entries', () => {
    const bare = { ...plan, harvestLogs: {}, succession: [], propagationOverrides: {} };
    expect(timelineYears(bare, today)).toEqual([2025, 2026, 2027, 2028]);
    const harvested = (date: string) => ({ ...bare, harvestLogs: { a: { records: [{ date }] } } });
    expect(timelineYears(harvested('2023-07-01'), today)[0]).toBe(2023);
    expect(timelineYears(harvested('0206-07-01'), today)[0]).toBe(2025);
  });
});

describe.each(plans)('%s', (name) => {
  const own = parsePlan(read(name));
  const years = timelineYears(own, today);
  const tasks = datesBetween(own, `${years[0]}-01-01`, `${years.at(-1)}-12-31`);

  it('has the same work in every month as a calendar of that year alone', () => {
    const kinds = kindsByMonth(tasks);
    for (const year of years) {
      const alone = datesBetween(own, `${year}-01-01`, `${year}-12-31`);
      for (let month = 1; month <= 12; month++) {
        const expected = tasksInMonth(alone, year, month);
        expect(tasksInMonth(tasks, year, month)).toEqual(expected);
        expect(kinds.get(monthIndex({ year, month })) ?? []).toEqual(
          ACTIVITY_KINDS.filter((kind) => expected.some((t) => t.kind === kind)),
        );
      }
    }
  });

  it('draws every date and no two over each other', () => {
    const rows = barRows(own, tasks, 'de');
    const drawn = rows.flatMap((row) => row.bars.map((bar) => bar.id));
    expect(new Set(drawn)).toEqual(new Set(tasks.map((t) => t.id)));
    // What two rows share is drawn in both; without such rows everything is drawn once.
    if (!name.startsWith('seasons')) expect(drawn).toHaveLength(tasks.length);
    for (const { bars, lanes } of rows) {
      for (const a of bars) {
        expect(a.lane).toBeLessThan(lanes);
        for (const b of bars) {
          if (a === b || a.lane !== b.lane || a.kind === b.kind) continue;
          expect(Math.abs(a.middle - b.middle)).toBeGreaterThanOrEqual((a.length + b.length) / 2);
        }
      }
    }
  });
});

describe('bars', () => {
  it('do not stop at New Year', () => {
    const [row] = barRows(plan, [task('harvest', '2026-11-16', '2027-02-28')], 'de');
    const [bar] = row?.bars ?? [];
    const start = (bar?.middle ?? 0) - (bar?.length ?? 0) / 2;
    expect(row?.bars).toHaveLength(1);
    expect(start).toBeCloseTo(monthIndex({ year: 2026, month: 11 }) + 0.5);
    expect(start + (bar?.length ?? 0)).toBeCloseTo(monthIndex({ year: 2027, month: 3 }));
  });

  it('keep a lane per kind, the same in every year', () => {
    const [row] = barRows(
      plan,
      [2026, 2027].flatMap((year) => [
        task('direct_sow', `${year}-03-20`, `${year}-05-29`),
        task('transplant', `${year}-04-03`, `${year}-05-15`),
        task('harvest', `${year}-06-12`, `${year}-09-04`),
      ]),
      'de',
    );
    expect(row?.lanes).toBe(2);
    expect(row?.bars.map(({ kind, lane }) => `${kind} ${lane}`)).toEqual([
      'direct_sow 0',
      'direct_sow 0',
      'transplant 1',
      'transplant 1',
      'harvest 0',
      'harvest 0',
    ]);
  });

  it('are sorted by the name of the species', () => {
    const labels = barRows(plan, tasksForYear(plan, 2027), 'de').map((row) => row.label);
    expect(labels.length).toBeGreaterThan(5);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'de')));
  });
});
