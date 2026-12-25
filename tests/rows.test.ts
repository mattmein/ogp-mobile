import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tasksForYear, tasksInMonth } from '../src/core/calendar';
import { applyOps } from '../src/core/harvest';
import { parsePlan } from '../src/core/plan';
import type { HarvestOp } from '../src/core/types';
import { parseQuantity } from '../src/ui/HarvestSheet';
import { calendarSections, harvestGroups, totalsOfYear } from '../src/ui/rows';

const text = readFileSync('tests/fixtures/plans/raised-bed.de.ogp', 'utf8');
const plan = parsePlan(text);
const bed = plan.beds.find((b) => b.plantIds.length > 3);
if (!bed) throw new Error('fixture has no planted bed');

const entry = (id: string, quantity: number, date = '2026-07-01') => ({
  id,
  date,
  quantity,
  unit: 'kg',
  quality: '',
  notes: '',
  journalNoteId: null,
});
const add = (targetId: string, id: string, quantity: number): HarvestOp => ({
  type: 'add',
  opId: id,
  targetId,
  speciesKey: 'x',
  speciesName: 'X',
  entry: entry(id, quantity),
  noteText: '',
});

describe('calendar rows', () => {
  it('names beds for the garden, and leaves them out for one bed', () => {
    const month = tasksInMonth(tasksForYear(plan, 2026), 2026, 7);
    const garden = calendarSections(plan, month, 'de', null).flatMap((s) => s.rows);
    expect(garden.length).toBeGreaterThan(0);
    expect(garden.some((row) => row.places.length > 0)).toBe(true);

    const own = tasksInMonth(tasksForYear(plan, 2026, bed.id), 2026, 7);
    const single = calendarSections(plan, own, 'de', bed.id).flatMap((s) => s.rows);
    expect(single.every((row) => row.places.length === 0)).toBe(true);
    expect(single.every((row) => row.count <= bed.plantIds.length)).toBe(true);
  });
});

describe('harvest rows', () => {
  it('puts every plant into exactly one row', () => {
    const rows = harvestGroups(plan, 'de', null, '2026-07-01').flatMap((g) => g.rows);
    const ids = rows.filter((row) => !row.isBed).flatMap((row) => row.targetIds);
    expect(ids.sort()).toEqual(plan.plants.map((p) => p.id).sort());
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('keeps a crop with the plant that was harvested last', () => {
    const [group] = harvestGroups(plan, 'de', bed.id, '2026-07-01');
    const crop = group?.rows.find((row) => row.targetIds.length > 1);
    if (!crop) throw new Error('fixture has no crop of several plants');
    const second = crop.targetIds[1] as string;
    const op = add(second, 'r1', 2);
    if (op.type === 'add') op.entry.date = '2099-01-01';
    const logged = parsePlan(applyOps(text, [op]).text);
    const again = harvestGroups(logged, 'de', bed.id, '2026-07-01')
      .flatMap((g) => g.rows)
      .find((row) => row.key === crop.key);
    expect(again?.targetId).toBe(second);
    expect(again?.entries[0]?.entry.id).toBe('r1');
  });

  it('still shows the harvest of a plant that is gone', () => {
    const history = { target_id: 'gone', species_name: 'Kohl', species_key: 'k', records: [] };
    const old = { ...plan, harvestLogs: { gone: history } };
    const last = harvestGroups(old, 'de', null, '2026-07-01').at(-1);
    expect(last).toMatchObject({ gone: true, rows: [{ label: 'Kohl' }] });
  });

  it('adds up one year and never mixes units', () => {
    const entries = [
      { entry: entry('a', 1.5) },
      { entry: entry('b', 2) },
      { entry: { ...entry('c', 4), unit: 'pcs' } },
      { entry: entry('d', 9, '2025-07-01') },
    ];
    expect(totalsOfYear(entries, 2026)).toEqual([
      { unit: 'kg', total: 3.5 },
      { unit: 'pcs', total: 4 },
    ]);
  });
});

describe('parseQuantity', () => {
  it.each([
    ['2,5', 2.5],
    [' 2.5 ', 2.5],
    ['12', 12],
    ['0,125', 0.125],
    ['1,250', 1.25],
    ['1.250', 'quantityUnclear'],
    ['1.234,5', 'quantityInvalid'],
    ['0', 'quantityInvalid'],
    ['-1', 'quantityInvalid'],
    ['', 'quantityInvalid'],
    ['zwei', 'quantityInvalid'],
  ])('%j → %j', (input, expected) => expect(parseQuantity(input, 'de')).toBe(expected));

  it('knows the English comma', () => {
    expect(parseQuantity('1.250', 'en')).toBe(1.25);
    expect(parseQuantity('1,250', 'en')).toBe('quantityUnclear');
  });
});
