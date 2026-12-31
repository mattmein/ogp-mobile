import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTIVITY_KINDS,
  hasFrostDates,
  kindsByPlant,
  lacksFrost,
  tasksBetween,
  tasksForYear,
  tasksInMonth,
} from '../src/core/calendar';
import { addDays, monthEnd, monthStart, parseFrost, todayIso } from '../src/core/dates';
import { parsePlan } from '../src/core/plan';
import type { ActivityKind, PlanModel, Task } from '../src/core/types';

const fixture = (path: string) =>
  readFileSync(new URL(`./fixtures/${path}`, import.meta.url), 'utf8');
const load = (name: string) => parsePlan(fixture(`plans/${name}.ogp`));

type Row = (string | null)[];
const golden = JSON.parse(fixture('golden/calendar.json')) as Record<string, Record<string, Row[]>>;
const cases = Object.entries(golden).flatMap(([name, years]) =>
  Object.keys(years).map((year) => [name, Number(year)] as const),
);
const rowsOf = (tasks: Task[]): string[] =>
  tasks
    .map((t) => [t.source, t.kind, t.speciesKey, t.start, t.end, t.bedId, t.id])
    .map((row) => JSON.stringify(row))
    .sort();
const goldenRows = (name: string, year: number): string[] =>
  (golden[name]?.[year] ?? []).map((row) => JSON.stringify(row)).sort();

/** A plan with one plant per entry; offsets in weeks. */
function plan(
  plants: { species: object; bed?: string; removed?: string }[],
  frost: object = { last_spring_frost: '04-15' },
): PlanModel {
  return parsePlan(
    JSON.stringify({
      version: '1.4',
      objects: [
        { type: 'rectangle', item_id: 'bed', object_type: 'RAISED_BED' },
        ...plants.map(({ species, bed, removed }, i) => ({
          type: 'circle',
          item_id: `p${i}`,
          object_type: 'PERENNIAL',
          parent_bed_id: bed,
          metadata: {
            plant_species: { scientific_name: '', common_name: 'Bean', ...species },
            plant_instance: { removal_date: removed },
          },
        })),
      ],
      location: { frost_dates: frost },
    }),
  );
}
const task = (start: string, end: string, kind: ActivityKind = 'harvest'): Task => ({
  id: `${kind}:${start}`,
  source: 'calendar',
  kind,
  speciesKey: 'bean',
  start,
  end,
  bedId: null,
});

describe('against the desktop', () => {
  it('has something to compare', () => {
    expect(cases).toHaveLength(21 * 3);
    expect(goldenRows('allotment', 2027).length).toBeGreaterThan(30);
  });

  it.each(cases)('%s %i has exactly the same tasks', (name, year) => {
    expect(rowsOf(tasksForYear(load(name), year))).toEqual(goldenRows(name, year));
  });

  it('lists only succession entries without frost dates', () => {
    expect(hasFrostDates(load('mediterranean-courtyard'))).toBe(false);
    expect(tasksForYear(load('mediterranean-courtyard'), 2027)).toEqual([]);
    const source = JSON.parse(fixture('plans/edge-cases.ogp'));
    delete source.location.frost_dates;
    const noFrost = parsePlan(JSON.stringify(source));
    expect(hasFrostDates(noFrost)).toBe(false);
    expect(tasksForYear(noFrost, 2027).map((t) => [t.kind, t.start, t.name])).toEqual([
      ['succession_sow', '2027-03-10', 'Spinat'],
      ['succession_sow', '2027-08-25', 'Salat'],
      ['succession_clear', '2027-05-10', 'Spinat'],
    ]);
  });
});

describe('per bed', () => {
  it.each(['raised-bed', 'allotment', 'family-garden'])('adds up to the garden in %s', (name) => {
    const model = load(name);
    // Only species that never stand outside a bed can add up.
    const loose = new Set(model.plants.filter((p) => !p.bedId).map((p) => p.speciesKey));
    const garden = tasksForYear(model, 2027).filter(
      (t) => t.source === 'succession' || !loose.has(t.speciesKey),
    );
    const perBed = model.beds
      .flatMap((bed) => tasksForYear(model, 2027, bed.id))
      .filter((t) => t.source === 'succession' || !loose.has(t.speciesKey));
    expect(garden.length).toBeGreaterThan(5);
    expect([...new Set(rowsOf(perBed))]).toEqual(rowsOf(garden));
  });

  it('shows the plants and succession entries of that bed only', () => {
    const model = load('edge-cases');
    const group = model.beds.find((b) => b.name === 'Gruppenbeet');
    const keys = new Set(tasksForYear(model, 2027, group?.id).map((t) => t.speciesKey));
    expect([...keys].sort()).toEqual(['allium sativum', 'solanum lycopersicum']);
    const other = tasksForYear(model, 2027, model.succession[0]?.bedId);
    expect(other.filter((t) => t.source === 'succession')).toHaveLength(3);
  });

  it('ends with the last plant of the bed, while the garden goes on', () => {
    const species = { harvest_start: 4, harvest_end: 12 }; // 13 May to 8 July 2027
    const model = plan([
      { species, bed: 'bed', removed: '2027-05-20' },
      { species, bed: 'bed', removed: '2027-06-01' },
      { species },
    ]);
    expect(tasksForYear(model, 2027, 'bed').map((t) => [t.start, t.end])).toEqual([
      ['2027-05-13', '2027-05-31'],
    ]);
    expect(tasksForYear(model, 2027).map((t) => t.end)).toEqual(['2027-07-08']);
    expect(tasksForYear(model, 2028, 'bed')).toEqual([]);
    expect(tasksForYear(model, 2028)).toHaveLength(1);
  });
});

describe('rules', () => {
  it('takes the topmost plant when two of a species differ', () => {
    const model = plan([
      { species: { harvest_start: 1, harvest_end: 2 } },
      { species: { harvest_start: 3, harvest_end: 4 } },
    ]);
    expect(tasksForYear(model, 2027).map((t) => t.start)).toEqual(['2027-05-06']);
  });

  it('reaches windows of other frost years', () => {
    const model = plan([{ species: { harvest_start: 104, harvest_end: 106 } }]);
    expect(tasksForYear(model, 2027).map((t) => t.id)).toEqual(['bean:harvest:2025']);
    const late = plan([{ species: { harvest_start: 30, harvest_end: 42 } }]);
    const ids = tasksBetween(late, '2027-01-01', '2027-01-31').map((t) => t.id);
    expect(ids).toEqual(['bean:harvest:2026']);
  });

  it('derives pricking out and hardening off, unless the gardener set them', () => {
    const species = { indoor_sow_start: -8, transplant_start: 2 };
    const model = plan([{ species }]);
    const dates = () => tasksForYear(model, 2027).map((t) => [t.kind, t.start, t.end, t.id]);
    expect(dates()).toEqual([
      ['prick_out', '2027-03-11', '2027-03-11', 'bean:prick_out:2027'],
      ['harden_off', '2027-04-19', '2027-04-29', 'bean:harden_off:2027'],
    ]);
    model.propagationOverrides = {
      bean: {
        prick_out: { start: '2027-03-15', end: '2027-03-16' },
        harden_off: { start: '2027-04-20', end: '2027-04-01' },
      },
    };
    expect(dates()[0]).toEqual(['prick_out', '2027-03-15', '2027-03-16', 'bean:prick_out:2027']);
    expect(dates()[1]?.[1]).toBe('2027-04-19'); // inverted: ignored
  });

  it('never measures from the other frost date', () => {
    const species = { anchor: 'first_frost', harvest_start: 0, harvest_end: 1 };
    expect(tasksForYear(plan([{ species }]), 2027)).toEqual([]);
    const both = plan([{ species }], { last_spring_frost: '99-99', first_fall_frost: '11-01' });
    expect(tasksForYear(both, 2027).map((t) => t.start)).toEqual(['2027-11-01']);
  });

  it('refuses an inverted period', () => {
    expect(() => tasksBetween(plan([]), '2027-02-01', '2027-01-01')).toThrow(RangeError);
  });
});

describe('for the screen', () => {
  it('sorts by kind of work, then date', () => {
    const tasks = tasksForYear(load('allotment'), 2027);
    const order = tasks.map((t) => `${ACTIVITY_KINDS.indexOf(t.kind)} ${t.start}`);
    expect(order).toEqual([...order].sort());
    expect(tasks.at(-1)?.kind).toBe('succession_clear');
  });

  it('puts a task into every month it touches', () => {
    const tasks = [
      task('2026-12-20', '2027-01-01'),
      task('2027-03-31', '2027-03-31', 'direct_sow'),
      task('2027-05-01', '2027-06-30', 'transplant'),
      task('2027-12-31', '2028-02-01'),
    ];
    expect(tasksInMonth(tasks, 2027, 1).map((t) => t.start)).toEqual(['2026-12-20']);
    expect(tasksInMonth(tasks, 2027, 2)).toEqual([]);
    expect(tasksInMonth(tasks, 2027, 4)).toEqual([]);
  });

  it('knows whose dates need a frost day the plan does not have', () => {
    const window = { harvest_start: 1, harvest_end: 2 };
    const model = plan([
      { species: { common_name: 'Apple', anchor: 'first_frost' } }, // no window at all
      { species: { anchor: 'first_frost', harvest_start: 1 } }, // half a window is none
      { species: window },
      { species: { ...window, anchor: 'first_frost' } },
      { species: { ...window, anchor: 'first_frost', harvest_periods: [] } }, // needs no frost
      { species: { common_name: 'Kale', anchor: 'first_frost', indoor_sow_start: -4, transplant_start: 0 } },
    ]);
    expect(model.plants.filter((p) => lacksFrost(model, p)).map((p) => p.id)).toEqual(['p3', 'p5']);
  });

  it('tells each plant what its species needs', () => {
    const model = plan([
      { species: { harvest_start: 1, harvest_end: 2, direct_sow_start: 0, direct_sow_end: 1 } },
      { species: {}, bed: 'bed' },
      { species: { common_name: 'Apple' } },
    ]);
    const kinds = kindsByPlant(model, [
      ...tasksForYear(model, 2027).reverse(),
      { ...task('2027-05-01', '2027-05-01', 'succession_sow'), source: 'succession', bedId: 'bed' },
    ]);
    expect([...kinds]).toEqual([
      ['p0', ['direct_sow', 'harvest']],
      ['p1', ['direct_sow', 'harvest']],
    ]);
  });
});

describe('dates', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it('adds days and weeks like Python', () => {
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2027-04-15', (-26) * 7)).toBe('2026-10-15');
    // date(2027, 4, 15) + timedelta(weeks=x): the rest of a day is dropped downwards
    expect(addDays('2027-04-15', (1.5) * 7)).toBe('2027-04-25');
    expect(addDays('2027-04-15', (-1.5) * 7)).toBe('2027-04-04');
    expect(addDays('2027-04-15', (1 / 7) * 7)).toBe('2027-04-16');
    expect([monthStart(2028, 2), monthEnd(2028, 2)]).toEqual(['2028-02-01', '2028-02-29']);
    expect(monthEnd(2027, 12)).toBe('2027-12-31');
  });

  it('reads stored frost dates, and nothing else', () => {
    expect(parseFrost('02-29', 2028)).toBe('2028-02-29');
    expect(parseFrost('02-29', 2027)).toBe('2027-03-01');
    for (const bad of [null, '', 'x', '04', '04/15', '04-31', '02-30', '13-01', '00-10', '4-15-1']) {
      expect(parseFrost(bad, 2027), String(bad)).toBeNull();
    }
    const model = plan([{ species: { harvest_start: 1, harvest_end: 2 } }], {
      last_spring_frost: '04-31',
      first_fall_frost: 'bald',
    });
    expect(hasFrostDates(model)).toBe(false);
    expect(tasksForYear(model, 2027)).toEqual([]);
  });

  it.each([
    ['America/Los_Angeles', 480, '2026-12-31'],
    ['Pacific/Auckland', -780, '2027-01-01'],
  ])('does not depend on the time zone %s', (tz, offset, today) => {
    process.env.TZ = tz;
    const newYear = new Date('2027-01-01T03:00:00Z');
    expect(newYear.getTimezoneOffset()).toBe(offset); // the zone really is in force
    expect(todayIso(newYear)).toBe(today);
    for (const name of ['allotment', 'edge-cases']) {
      expect(rowsOf(tasksForYear(load(name), 2027))).toEqual(goldenRows(name, 2027));
    }
  });
});
