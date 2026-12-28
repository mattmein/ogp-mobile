import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bearsOnWood, isIn, membersOf, ORCHARD } from '../src/core/areas';
import { concerns, datesBetween, kindsByPlant, tasksBetween } from '../src/core/calendar';
import { plantsLabel } from '../src/core/names';
import { parsePlan } from '../src/core/plan';
import { daysOf, fromToken, readPeriods, timesBetween, tokenOf } from '../src/core/seasons';
import type { Plant } from '../src/core/types';
import { troubleRows } from '../src/ui/journal';
import { calendarRow, harvestGroups } from '../src/ui/rows';
import { monthTasks, readTicks, taskName } from '../src/ui/tasks';
import { barRows, positionOf } from '../src/ui/timeline';

const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const load = (name: string) => parsePlan(read(`plans/${name}.ogp`));
const plan = load('seasons');
const [first, last] = ['2026-01-01', '2028-12-31'] as const;
const dates = datesBetween(plan, first, last);

const period = (start: string, end: string) => ({ start, end });
const find = (test: (plant: Plant) => boolean): Plant => {
  const plant = plan.plants.find(test);
  if (!plant) throw new Error('not in the fixture');
  return plant;
};
const boskoop = find((plant) => plant.variety === 'Boskoop');
const elstar = find((plant) => plant.variety === 'Elstar');

describe('periods in a plan', () => {
  it('are read like the desktop reads them', () => {
    expect(readPeriods([period('08-20', '10-15'), period('06-15', '07-10')])).toEqual([
      period('06-15', '07-10'),
      period('08-20', '10-15'),
    ]);
    expect(readPeriods([])).toEqual([]);
    expect(readPeriods([period('02-29', '02-29'), period('12-01', '02-28')])).toHaveLength(2);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a text', '06-01'],
    ['an entry that is none', [null]],
    ['a missing end', [{ start: '06-01' }]],
    ['a stray key', [{ ...period('06-01', '06-30'), note: '' }]],
    ['a day that is none', [period('02-30', '03-10')]],
    ['a day without zeros', [period('6-1', '6-30')]],
    ['a day twice', [period('06-01', '06-30'), period('06-30', '07-10')]],
    ['a day twice over New Year', [period('12-01', '01-31'), period('01-31', '02-10')]],
    ['seven of them', ['01', '02', '03', '04', '05', '06', '07'].map((m) => period(`${m}-01`, `${m}-02`))],
  ])('are not stated: %s', (_, raw) => expect(readPeriods(raw)).toBeNull());

  it('become days of a year', () => {
    expect(daysOf(period('12-01', '02-29'), 2027)).toEqual({ start: '2027-12-01', end: '2028-02-29' });
    expect(daysOf(period('12-01', '02-29'), 2026)).toEqual({ start: '2026-12-01', end: '2027-03-01' });
    const winter = [period('12-01', '02-28')];
    expect(timesBetween(winter, '2027-01-05', '2027-01-05').map(({ start }) => start)).toEqual(['2026-12-01']);
    expect(timesBetween(winter, '2027-03-01', '2027-11-30')).toEqual([]);
    expect(tokenOf(period('06-15', '07-10'))).toBe('0615-0710');
    expect(fromToken('0615-0710')).toEqual(period('06-15', '07-10'));
  });

  it('count for the plant before its species', () => {
    expect(boskoop.harvest).toEqual([period('10-01', '10-25')]);
    expect(elstar.harvest).toEqual([period('09-15', '10-10')]);
    expect(boskoop.bloom).toEqual(elstar.bloom);
    // Too young to bear: an empty list is an answer, one that cannot be read is none.
    expect(find((plant) => plant.commonName === 'Cherry Tree').harvest).toEqual([]);
    expect(find((plant) => plant.commonName === 'Peach Tree').harvest).toEqual([period('07-20', '08-20')]);
    expect(find((plant) => plant.commonName === 'Raspberry').harvest).toBeNull();
  });
});

describe('the chart', () => {
  type Golden = [key: string, varieties: string[], bars: [kind: string, start: string, end: string][]];
  const golden = JSON.parse(read('golden/seasons.json')) as Golden[];
  const rows = barRows(plan, dates, 'en');

  it('has the rows and the bars of the desktop', () => {
    const ours = rows
      .map(({ key, label, tasks }) => ({
        key: key.split(' {')[0]?.split(' [')[0],
        varieties: /\((.*)\)/.exec(label)?.[1] ?? '',
        bars: tasks.flatMap((t) => (t.period ? [`${t.kind} ${t.start} ${t.end}`] : [])).sort(),
      }))
      .filter(({ bars }) => bars.length);
    const theirs = golden
      .filter(([, , bars]) => bars.length)
      .map(([key, varieties, bars]) => ({ key, varieties: varieties.sort().join(', '), bars: bars.map((b) => b.join(' ')) }));
    const byText = (a: object, b: object) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
    expect(theirs.length).toBeGreaterThan(10);
    expect(ours.sort(byText)).toEqual(theirs.sort(byText));
  });

  it('leaves out a plant without any date', () => {
    const labels = rows.map(({ label }) => label);
    expect(labels).toContain('Currant');
    expect(labels).toContain('Cherry Tree'); // it blooms
    expect(labels).not.toContain('Gooseberry');
    expect(labels).not.toContain('Raspberry');
  });

  it('shows what grows in one area only', () => {
    const orchard = barRows(plan, datesBetween(plan, first, last, ORCHARD), 'en', ORCHARD);
    expect(orchard.map(({ label }) => label)).not.toContain('Strawberry');
    expect(orchard.find(({ label }) => label === 'Fig Tree')?.bars).toHaveLength(9);
  });

  it('draws a plant that is felled up to its last day', () => {
    const plum = rows.find(({ label }) => label === 'Plum Tree');
    const ends = plum?.bars.map(({ middle, length }) => middle + length / 2) ?? [];
    expect(ends.at(-1)).toBeCloseTo(positionOf('2027-08-25'));
  });
});

describe('who a date is about', () => {
  const ofApple = (start: string) => dates.find((t) => t.kind === 'harvest' && t.start === start);

  it('tells two apple trees apart', () => {
    const late = ofApple('2027-10-01');
    if (!late) throw new Error('no harvest');
    expect(concerns(late, boskoop)).toBe(true);
    expect(concerns(late, elstar)).toBe(false);
    expect(calendarRow(plan, late, 'de', null)).toMatchObject({ label: 'Apfelbaum (Boskoop)', count: 1, others: 0 });
    const early = ofApple('2027-09-15');
    if (!early) throw new Error('no harvest');
    expect(calendarRow(plan, early, 'de', null)).toMatchObject({ label: 'Apfelbaum (Elstar, Topaz)', count: 2 });
    const ripe = kindsByPlant(plan, [late]);
    expect([...ripe]).toEqual([[boskoop.id, ['harvest']]]);
  });

  it('keeps a plant that counts from the frost out of the others’ periods', () => {
    const berries = tasksBetween(plan, '2027-06-01', '2027-09-01').filter(
      (t) => t.speciesKey === 'fragaria ananassa' && t.kind === 'harvest',
    );
    const about = berries.map((t) => plan.plants.filter((plant) => concerns(t, plant)).length);
    expect(berries.map((t) => !!t.period)).toEqual([true, true, false]);
    expect(about).toEqual([2, 1, 1]);
  });

  it('names them by variety, own name or number', () => {
    const tree = (more: Partial<Plant>): Plant => ({ ...elstar, variety: '', name: '', number: null, ...more });
    expect(plantsLabel([tree({ number: 2 })], 'de')).toBe('Apfelbaum 2');
    expect(plantsLabel([tree({ name: 'Omas Baum' })], 'de')).toBe('Omas Baum');
    expect(plantsLabel([tree({ number: 1 }), tree({ variety: 'Topaz' })], 'de')).toBe('Apfelbaum');
    expect(plantsLabel([tree({ variety: 'Apfel' })], 'de')).toBe('Apfelbaum');
  });
});

describe('bloom', () => {
  it('is shown, but never work', () => {
    const may = datesBetween(plan, '2027-05-01', '2027-05-31');
    expect(may.some((t) => t.kind === 'bloom')).toBe(true);
    expect(tasksBetween(plan, '2027-05-01', '2027-05-31').some((t) => t.kind === 'bloom')).toBe(false);
    const { late } = monthTasks(plan, [], { year: 2027, month: 5 }, '2027-05-10', null, readTicks(plan, '2027-05-10'));
    expect(late.work.some((t) => t.kind === 'bloom')).toBe(false);
  });

  it('comes last where a plant has work, too', () => {
    const june = datesBetween(plan, '2027-05-31', '2027-06-02').filter((t) => t.speciesKey === 'fragaria ananassa');
    const kinds = [...kindsByPlant(plan, june).values()];
    expect(kinds).toContainEqual(['harvest', 'bloom']);
  });
});

it('names a ticked harvest with its days', () => {
  const name = taskName(plan, 'ficus carica:harvest@0820-1015:2027', 'de');
  expect(name.replace(/\s/g, ' ')).toBe('Feigenbaum: Ernten, 20. Aug. – 15. Okt.');
  expect(taskName(plan, 'ficus carica:harvest@9999-9999:2027', 'de')).toBe('Feigenbaum: Ernten');
});

describe('the orchard', () => {
  const inOrchard = (name: string) => {
    const model = load(name);
    return [...new Set(model.plants.filter((p) => isIn(ORCHARD, p)).map((p) => p.commonName))].sort();
  };
  it.each([
    ['family-garden', ['Apple Tree', 'Blueberry', 'Cherry Tree', 'Currant', 'Gooseberry', 'Pear Tree', 'Raspberry']],
    ['food-forest', ['Apple Tree', 'Pear Tree', 'Plum Tree', 'Walnut Tree']],
    ['mediterranean-courtyard', ['Grape Vine']],
    ['wildlife-garden', ['Elderberry']], // flax is a shrub to the desktop, too
    ['edge-cases', []],
    ['roof-terrace', []],
  ])('of %s', (name, expected) => expect(inOrchard(name)).toEqual(expected));

  it('knows fruit on wood, with or without a full record', () => {
    const shrub = { permaculture_layer: 'shrub', cycle: 'perennial', edible: true };
    expect(bearsOnWood('SHRUB', { ...shrub, edible_parts: ['fruit'] }, false)).toBe(true);
    expect(bearsOnWood('SHRUB', { ...shrub, edible_parts: ['leaves'] }, false)).toBe(false);
    expect(bearsOnWood('SHRUB', { ...shrub, edible: false }, false)).toBe(false);
    expect(bearsOnWood('SHRUB', { ...shrub, edible: false }, true)).toBe(true); // somebody picks its hips
    expect(bearsOnWood('SHRUB', { edible: true }, false)).toBe(true);
    expect(bearsOnWood('SHRUB', { ...shrub, cycle: 'annual' }, true)).toBe(false);
    expect(bearsOnWood('PERENNIAL', { edible: true }, true)).toBe(false);
    expect(bearsOnWood('TREE', { edible: true, edible_parts: [] }, false)).toBe(true);
    expect(bearsOnWood('TREE', {}, false)).toBe(false);
  });

  it('is an area like a bed', () => {
    const trees = membersOf(plan, ORCHARD);
    expect(trees).toContain(boskoop.id);
    expect(datesBetween(plan, first, last, ORCHARD).every((t) => t.speciesKey !== 'fragaria ananassa')).toBe(true);
    const [group, ...more] = harvestGroups(plan, 'de', ORCHARD, '2027-10-12');
    expect(more).toEqual([]);
    expect(group).toMatchObject({ area: ORCHARD, title: null, gone: false });
    expect(group?.rows.flatMap((row) => row.targetIds).sort()).toEqual([...trees].sort());
    // On 12 October the Boskoop is ripe and the Elstar is over.
    const ripe = group?.rows.filter((row) => row.inSeason).flatMap((row) => row.targetIds);
    expect(ripe).toContain(boskoop.id);
    expect(ripe).not.toContain(elstar.id);
    const sick = { records: [{ id: 'r', name: 'Schorf' }] };
    const logged = { ...plan, pestLogs: { [boskoop.id]: sick, elsewhere: sick } };
    expect(troubleRows(logged, 'de', ORCHARD).map((row) => row.targetId)).toEqual([boskoop.id]);
  });

  it('is a group of its own in the harvest of the garden', () => {
    const groups = harvestGroups(plan, 'de', null, '2027-07-01');
    expect(groups.map((group) => group.area)).toEqual([plan.beds[0]?.id, ORCHARD]);
    const loose = harvestGroups(load('edge-cases'), 'de', null, '2027-07-01').find((g) => !g.area && !g.gone);
    expect(loose?.rows.length).toBeGreaterThan(0);
  });
});
