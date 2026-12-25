import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyOps,
  desktopSpeciesFor,
  entriesOf,
  formatQuantity,
  harvestNoteText,
  PlanWriteError,
  unitLabel,
  UNITS,
} from '../src/core/harvest';
import { parsePlan } from '../src/core/plan';
import type { HarvestEntry, HarvestOp, Lang } from '../src/core/types';

const dir = new URL('./fixtures/plans/', import.meta.url);
const read = (name: string) => readFileSync(new URL(`${name}.ogp`, dir), 'utf8');
const golden = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/golden/${name}.json`, import.meta.url), 'utf8')) as T;

type Dict = Record<string, any>;
interface Snapshot {
  harvest_logs: Dict;
  garden_journal_notes: Dict;
}
interface Case {
  plan: string;
  lang: Lang;
  target: string;
  species_key: string;
  species_name: string;
  record: { id: string; date: string; quantity: number; unit: string; quality: string; notes: string };
  note_id: string;
  after_add: Snapshot;
  after_edit: Snapshot;
  after_delete: Snapshot;
}

const NOW = new Date('2026-12-25T10:00:00.123Z');
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CARROT = uid(24);

const entry = (n: number, over: Partial<HarvestEntry> = {}): HarvestEntry => ({
  id: uid(n),
  date: '2026-12-20',
  quantity: 2.5,
  unit: 'kg',
  quality: '',
  notes: '',
  journalNoteId: uid(n + 1),
  ...over,
});
const add = (e: HarvestEntry, targetId = CARROT): HarvestOp => ({
  type: 'add',
  opId: `add-${e.id}`,
  targetId,
  speciesKey: 'daucus carota',
  speciesName: 'Karotte',
  entry: e,
  noteText: harvestNoteText(e, 'Karotte', 'de'),
});
const edit = (base: HarvestEntry, over: Partial<HarvestEntry>, opId = 'edit'): HarvestOp => {
  const next = { ...base, ...over };
  const noteText = harvestNoteText(next, 'Karotte', 'de');
  return { type: 'edit', opId, targetId: CARROT, base, entry: next, noteText };
};
const remove = (base: HarvestEntry, opId = 'delete'): HarvestOp => ({
  type: 'delete',
  opId,
  targetId: CARROT,
  base,
});

const run = (text: string, ...ops: HarvestOp[]) => applyOps(text, ops, NOW);
const force = (text: string, op: HarvestOp) =>
  applyOps(text, [op], NOW, { force: new Set([op.opId]) });
const outcomes = (result: ReturnType<typeof applyOps>) => result.results.map((r) => r.outcome);

/** Top-level key → its text, cut by indentation: independent of the code under test. */
const sections = (text: string) =>
  new Map(
    text
      .slice(2, -2)
      .split(/,\n(?= {2}")/)
      .map((part) => [part.slice(3, part.indexOf('":')), part]),
  );
const TOUCHED = ['metadata', 'harvest_logs', 'garden_journal_notes'];
function expectRestUntouched(after: string, before: string) {
  const rest = (text: string) => [...sections(text)].filter(([key]) => !TOUCHED.includes(key));
  expect(rest(before).length).toBeGreaterThan(4);
  expect(rest(after)).toEqual(rest(before));
  const { metadata, version } = JSON.parse(after) as Dict;
  const old = JSON.parse(before) as Dict;
  expect(metadata).toEqual({ ...old.metadata, modified: '2026-12-25T10:00:00.123000+00:00' });
  expect(version).toBe(old.version);
}
const harvestOf = (text: string): Snapshot => {
  const { harvest_logs = {}, garden_journal_notes = {} } = JSON.parse(text) as Dict;
  return { harvest_logs, garden_journal_notes };
};
const record = (text: string, id: string, target = CARROT): Dict | undefined =>
  harvestOf(text).harvest_logs[target]?.records.find((r: Dict) => r.id === id);

const EDGE = read('edge-cases');
/** The two entries of the edge-case plan. */
const FIRST: HarvestEntry = {
  id: uid(41),
  date: '2026-07-01',
  quantity: 1.25,
  unit: 'kg',
  quality: '',
  notes: '',
  journalNoteId: uid(51),
};
const SECOND: HarvestEntry = {
  ...FIRST,
  id: uid(42),
  date: '2026-08-01',
  quantity: 3,
  unit: 'bunch',
  journalNoteId: null,
};

describe('like the desktop commands', () => {
  for (const g of golden<Case[]>('harvest')) {
    it(`add, edit, delete: ${g.plan} (${g.lang}, ${g.species_name})`, () => {
      const start = read(g.plan);
      const species = desktopSpeciesFor(parsePlan(start), g.target, g.lang);
      expect(species).toEqual({ speciesKey: g.species_key, speciesName: g.species_name });
      const note = (e: HarvestEntry) => harvestNoteText(e, g.species_name, g.lang);

      const { id, date, quantity, unit, quality, notes } = g.record;
      const first = { id, date, quantity, unit, quality, notes, journalNoteId: g.note_id };
      const ids = { opId: 'op', targetId: g.target };
      const added = run(start, {
        type: 'add', ...ids, ...species, entry: first, noteText: note(first),
      });
      expect(outcomes(added)).toEqual(['applied']);
      expect(harvestOf(added.text)).toEqual(g.after_add);
      expectRestUntouched(added.text, start);

      const second = {
        ...first, date: '2026-12-21', quantity: 1234, unit: 'bunch', quality: '', notes: '',
      };
      const edited = run(added.text, {
        type: 'edit', ...ids, base: first, entry: second, noteText: note(second),
      });
      expect(outcomes(edited)).toEqual(['applied']);
      expect(harvestOf(edited.text)).toEqual(g.after_edit);
      expectRestUntouched(edited.text, start);

      const deleted = run(edited.text, { type: 'delete', ...ids, base: second });
      expect(outcomes(deleted)).toEqual(['applied']);
      expect(harvestOf(deleted.text)).toEqual(g.after_delete);
      expectRestUntouched(deleted.text, start);

      // Nothing of the detour stays, and no foreign byte moved: only the timestamp differs.
      const untimed = (text: string) => text.replace(/"modified": "[^"]*"/, '');
      expect(untimed(deleted.text) === untimed(start)).toBe(true);

      const all = run(start, ...[
        { type: 'add', ...ids, ...species, entry: first, noteText: note(first) } as const,
        { type: 'edit', ...ids, base: first, entry: second, noteText: note(second) } as const,
      ]);
      expect(all.text === edited.text).toBe(true);
    });
  }

  it('writes keys and floats the way the desktop does', () => {
    const { text } = run(
      read('japanese-garden'),
      add(entry(700, { quantity: 2, quality: 'süß 🍅', notes: 'a\nb' })),
    );
    const parts = sections(text);
    expect([...parts.keys()].slice(-2)).toEqual(['harvest_logs', 'garden_journal_notes']);
    expect(parts.get('harvest_logs')).toBe(`  "harvest_logs": {
    "${CARROT}": {
      "target_id": "${CARROT}",
      "records": [
        {
          "id": "${uid(700)}",
          "date": "2026-12-20",
          "quantity": 2.0,
          "unit": "kg",
          "quality": "s\\u00fc\\u00df \\ud83c\\udf45",
          "notes": "a\\nb",
          "journal_note_id": "${uid(701)}"
        }
      ],
      "species_key": "daucus carota",
      "species_name": "Karotte"
    }
  }`);
    expect(parts.get('garden_journal_notes')).toBe(`  "garden_journal_notes": {
    "${uid(701)}": {
      "id": "${uid(701)}",
      "date": "2026-12-20",
      "text": "2 kg Karotte geerntet",
      "scene_x": 0.0,
      "scene_y": 0.0,
      "tags": [
        "harvest"
      ]
    }
  }`);
  });

  it('leaves out empty fields', () => {
    const op = { ...add(entry(700, { journalNoteId: null })), speciesKey: '', speciesName: '' };
    const { text } = run(read('japanese-garden'), op);
    expect(JSON.parse(text).harvest_logs).toEqual({
      [CARROT]: {
        target_id: CARROT,
        records: [{ id: uid(700), date: '2026-12-20', quantity: 2.5, unit: 'kg' }],
      },
    });
    expect(JSON.parse(text)).not.toHaveProperty('garden_journal_notes');
  });

  it('refreshes the cached species, but only with a value', () => {
    const renamed = run(EDGE, { ...add(entry(700)), speciesKey: 'neu', speciesName: 'Neu' } as HarvestOp);
    expect(harvestOf(renamed.text).harvest_logs[CARROT]).toMatchObject({
      species_key: 'neu',
      species_name: 'Neu',
    });
    const blank = run(EDGE, { ...add(entry(700)), speciesKey: '', speciesName: '' } as HarvestOp);
    expect(harvestOf(blank.text).harvest_logs[CARROT]).toMatchObject({
      species_key: 'daucus carota',
      species_name: 'Karotte',
    });
  });
});

describe('nothing is lost', () => {
  const data = JSON.parse(EDGE) as Dict;
  data.harvest_logs[CARROT].records[0].photo_path = 'fotos/möhre.jpg';
  data.harvest_logs[CARROT].records[0].future = { deep: [1, { x: null }] };
  data.harvest_logs[CARROT].future_history = 'bleibt';
  data.garden_journal_notes[uid(51)].mood = '🙂';
  data.future_top = { a: 'ü' };
  const rich = JSON.stringify(data, null, 2).replace(
    '"future_top": {',
    '"future_top": {\n    "10": 1.0,\n    "2": 12345678901234567890.10,',
  );

  it('keeps unknown keys, odd keys and long numbers', () => {
    const { text, results } = run(rich, edit(FIRST, { quantity: 1.5, quality: 'gut' }));
    expect(results).toEqual([{ opId: 'edit', outcome: 'applied' }]);
    expect(sections(text).get('future_top')).toBe(
      '  "future_top": {\n    "10": 1.0,\n    "2": 12345678901234567890.10,\n    "a": "\\u00fc"\n  }',
    );
    expect(record(text, uid(41))).toEqual({
      ...data.harvest_logs[CARROT].records[0],
      quantity: 1.5,
      quality: 'gut',
    });
    expect(harvestOf(text).harvest_logs[CARROT].future_history).toBe('bleibt');
    expect(harvestOf(text).garden_journal_notes[uid(51)]).toEqual({
      ...data.garden_journal_notes[uid(51)],
      text: '1,5 kg Karotte geerntet',
    });
  });

  it('touches only the changed fields: a foreign integer stays an integer', () => {
    const { text } = run(EDGE, edit(SECOND, { notes: 'spät' }));
    expect(text).toContain('"quantity": 3,');
    expect(record(text, uid(42))).toEqual({
      id: uid(42), date: '2026-08-01', quantity: 3, unit: 'bunch', notes: 'spät',
    });
    // No note was linked, so none appears.
    expect(sections(text).get('garden_journal_notes')).toBe(
      sections(EDGE).get('garden_journal_notes'),
    );
  });

  it('gives back the very same text when nothing was applied', () => {
    const odd = ' {"objects":[],"n":1.0} ';
    expect(run(odd).text).toBe(odd);
    expect(run(odd, remove(FIRST))).toEqual({
      text: odd,
      results: [{ opId: 'delete', outcome: 'already' }],
    });
  });

  it('keeps the entries of two phones, in either order', () => {
    const a = add(entry(700));
    const b = add(entry(710, { quantity: 1 }));
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const { text } = run(run(EDGE, x).text, y);
      const { harvest_logs, garden_journal_notes } = harvestOf(text);
      expect(harvest_logs[CARROT].records.map((r: Dict) => r.id).sort()).toEqual(
        [uid(41), uid(42), uid(700), uid(710)],
      );
      expect(Object.keys(garden_journal_notes).sort()).toEqual([uid(51), uid(701), uid(711)]);
    }
  });
});

describe('replay', () => {
  const start = entry(700);
  const middle = { ...start, quantity: 3 };
  const end = { ...middle, notes: 'fertig' };

  it('a second time changes nothing', () => {
    for (const op of [add(start), edit(FIRST, { quantity: 9 }), remove(FIRST)]) {
      const once = run(EDGE, op);
      expect(outcomes(once)).toEqual(['applied']);
      const twice = run(once.text, op);
      expect(outcomes(twice)).toEqual(['already']);
      expect(twice.text).toBe(once.text);
    }
  });

  it('a whole queue whose answer got lost is no conflict', () => {
    const queue = [
      add(start),
      edit(start, { quantity: 3 }, 'e1'),
      edit(middle, { notes: 'fertig' }, 'e2'),
      edit(FIRST, { quantity: 9 }, 'e3'),
      remove({ ...FIRST, quantity: 9 }),
    ];
    const once = run(EDGE, ...queue);
    expect(outcomes(once)).toEqual(['applied', 'applied', 'applied', 'applied', 'applied']);
    expect(record(once.text, uid(700))).toMatchObject({ quantity: 3, notes: 'fertig' });
    expect(record(once.text, uid(41))).toBeUndefined();
    const twice = run(once.text, ...queue);
    expect(outcomes(twice)).toEqual(['already', 'already', 'already', 'already', 'already']);
    expect(twice.text).toBe(once.text);
    // Half of the queue had arrived.
    const half = run(run(EDGE, ...queue.slice(0, 2)).text, ...queue);
    expect(outcomes(half)).toEqual(['already', 'already', 'applied', 'applied', 'applied']);
    expect(harvestOf(half.text)).toEqual(harvestOf(once.text));
  });

  it('an entry added and deleted offline never reaches the file', () => {
    const result = run(EDGE, add(start), remove(start));
    expect(outcomes(result)).toEqual(['already', 'already']);
    expect(result.text).toBe(EDGE);
  });

  it('a foreign change between the steps is still found', () => {
    const foreign = run(EDGE, add({ ...end, quantity: 77 })).text;
    expect(outcomes(run(foreign, edit(start, { quantity: 3 }), edit(middle, end, 'e2')))).toEqual([
      'conflict',
      'conflict',
    ]);
  });
});

describe('conflicts', () => {
  const foreign = run(EDGE, edit(FIRST, { quantity: 7, notes: 'Desktop' })).text;
  const theirs = { ...FIRST, quantity: 7, notes: 'Desktop' };
  const gone = run(EDGE, remove(FIRST)).text;

  it('reports a changed entry and leaves the file alone', () => {
    for (const op of [edit(FIRST, { quantity: 2 }), remove(FIRST)]) {
      expect(run(foreign, op)).toEqual({
        text: foreign,
        results: [{ opId: op.opId, outcome: 'conflict', current: theirs }],
      });
    }
  });

  it('reports a removed entry', () => {
    const op = edit(FIRST, { quantity: 2 });
    expect(run(gone, op)).toEqual({
      text: gone,
      results: [{ opId: 'edit', outcome: 'conflict', current: null }],
    });
    expect(outcomes(run(gone, remove(FIRST)))).toEqual(['already']);
  });

  it('one conflict does not stop the other changes', () => {
    const result = run(foreign, edit(FIRST, { quantity: 2 }), add(entry(700)));
    expect(outcomes(result)).toEqual(['conflict', 'applied']);
    expect(record(result.text, uid(41))).toMatchObject({ quantity: 7, notes: 'Desktop' });
    expect(record(result.text, uid(700))).toBeDefined();
  });

  it('force overwrites every field with the wanted entry', () => {
    const { text, results } = force(foreign, edit(FIRST, { quantity: 2 }));
    expect(results).toEqual([{ opId: 'edit', outcome: 'applied' }]);
    expect(record(text, uid(41))).toEqual({
      id: uid(41), date: '2026-07-01', quantity: 2, unit: 'kg', journal_note_id: uid(51),
    });
    expect(harvestOf(text).garden_journal_notes[uid(51)].text).toBe('2 kg Karotte geerntet');
  });

  it('force deletes a changed entry with its note', () => {
    const { text, results } = force(foreign, remove(FIRST));
    expect(results).toEqual([{ opId: 'delete', outcome: 'applied' }]);
    expect(record(text, uid(41))).toBeUndefined();
    expect(record(text, uid(42))).toBeDefined();
    expect(JSON.parse(text)).not.toHaveProperty('garden_journal_notes');
  });

  it('force brings a removed entry and its note back', () => {
    const { text } = force(gone, edit(FIRST, { quantity: 2 }));
    expect(record(text, uid(41))).toEqual({
      id: uid(41), date: '2026-07-01', quantity: 2, unit: 'kg', journal_note_id: uid(51),
    });
    expect(harvestOf(text).garden_journal_notes[uid(51)]).toMatchObject({
      date: '2026-07-01', text: '2 kg Karotte geerntet', tags: ['harvest'],
    });
    expect(harvestOf(text).harvest_logs[CARROT].species_name).toBe('Karotte');
  });

  it('a lost history gets its species from the plan again', () => {
    const empty = run(gone, remove(SECOND)).text;
    expect(JSON.parse(empty)).not.toHaveProperty('harvest_logs');
    const { text } = force(empty, edit(FIRST, { quantity: 2 }));
    expect(harvestOf(text).harvest_logs[CARROT]).toMatchObject({
      target_id: CARROT, species_key: 'daucus carota', species_name: 'Carrot',
    });
  });

  it('a note link the desktop cut at a season change is no conflict', () => {
    const data = JSON.parse(EDGE) as Dict;
    delete data.harvest_logs[CARROT].records[0].journal_note_id;
    delete data.garden_journal_notes;
    const { text, results } = run(JSON.stringify(data), edit(FIRST, { quantity: 2 }));
    expect(results[0]?.outcome).toBe('applied');
    expect(record(text, uid(41))).not.toHaveProperty('journal_note_id');
    expect(JSON.parse(text)).not.toHaveProperty('garden_journal_notes');
  });
});

describe('refuses to write', () => {
  const plan = (over: Dict) => JSON.stringify({ version: '1.4', objects: [], ...over });
  it.each([
    ['newer-version', plan({ version: '1.6' })],
    ['newer-version', plan({ version: 2.5 })],
    ['bad-harvest-data', plan({ harvest_logs: [] })],
    ['bad-harvest-data', plan({ harvest_logs: null })],
    ['bad-harvest-data', plan({ harvest_logs: { [CARROT]: 'x' } })],
    ['bad-harvest-data', plan({ harvest_logs: { [CARROT]: { records: {} } } })],
    ['bad-harvest-data', plan({ garden_journal_notes: [] })],
    ['not-a-plan', '{"a": 1}'],
    ['not-a-plan', '[]'],
    ['not-json', plan({}).slice(0, -1)],
  ])('%s: %s', (code, text) => {
    const write = () => run(text, add(entry(700)));
    expect(write).toThrow(PlanWriteError);
    expect(write).toThrow(code);
  });

  it('has nothing to refuse without a change', () => {
    const newer = plan({ version: '1.6' });
    expect(run(newer)).toEqual({ text: newer, results: [] });
  });

  it('accepts format 1.5, but no quantity JSON cannot hold', () => {
    expect(JSON.parse(run(plan({ version: '1.5' }), add(entry(700))).text).version).toBe('1.5');
    expect(() => run(plan({}), add(entry(700, { quantity: NaN })))).toThrow(RangeError);
  });
});

describe('reading', () => {
  it('lists entries newest first, the later added first on one day', () => {
    const logs = {
      a: { records: [{ id: '1', date: '2026-05-01' }, { id: '2', date: '2026-06-01' }] },
      b: { records: [{ id: '3', date: '2026-06-01' }, { id: '4', date: '2025-01-01' }] },
      c: { records: [{ id: '5', date: '2027-01-01' }] },
    };
    const rows = entriesOf(logs, ['a', 'b', 'a', 'missing', 'constructor']);
    expect(rows.map((r) => r.targetId + r.entry.id)).toEqual(['b3', 'a2', 'a1', 'b4']);
  });

  it('forgives a broken record like HarvestRecord.from_dict', () => {
    const records = [{}, { quantity: ' 2.5 ', unit: null, notes: 7 }, { quantity: 'viel' }, null];
    const blank = { id: '', date: '', unit: 'kg', quality: '', notes: '', journalNoteId: null };
    expect(entriesOf({ a: { records }, b: { records: 1 }, c: null }, 'abc').map((r) => r.entry)).toEqual(
      [
        { ...blank, quantity: 0 },
        { ...blank, quantity: 2.5, unit: '' },
        { ...blank, quantity: 0 },
      ],
    );
  });
});

describe('words', () => {
  it('writes the desktop’s note', () => {
    const e = { quantity: 2.5, unit: 'kg' };
    expect(harvestNoteText(e, 'Salat', 'de')).toBe('2,5 kg Salat geerntet');
    expect(harvestNoteText(e, '', 'de')).toBe('2,5 kg geerntet');
    expect(harvestNoteText(e, 'Dill', 'en')).toBe('Harvested 2.5 kg of Dill');
    expect(harvestNoteText(e, '', 'en')).toBe('Harvested 2.5 kg');
  });

  it('formats quantities', () => {
    expect([0, 3, 100, 1234, 2.5, 0.125, 1.23456, 0.0004].map((v) => formatQuantity(v, 'de'))).toEqual(
      ['0', '3', '100', '1234', '2,5', '0,125', '1,235', '0'],
    );
    expect(formatQuantity(1234.5, 'en')).toBe('1234.5');
  });

  it('labels units', () => {
    expect(UNITS.map((u) => unitLabel(u, 'de'))).toEqual(
      ['kg', 'g', 'lb', 'oz', 'Stk.', 'Bund', 'l'],
    );
    expect(UNITS.map((u) => unitLabel(u, 'en'))).toEqual([...UNITS]);
    expect(unitLabel('Kisten', 'de')).toBe('Kisten');
  });
});

describe('where an entry belongs', () => {
  const plan = parsePlan(EDGE);

  it('names plants, beds and unnamed beds', () => {
    expect(desktopSpeciesFor(plan, CARROT, 'de')).toEqual({
      speciesKey: 'daucus carota', speciesName: 'Carrot',
    });
    expect(desktopSpeciesFor(plan, uid(26), 'de').speciesKey).toBe('eigene:42');
    const unnamed = parsePlan(
      `{"objects":[{"type":"rectangle","item_id":"b","object_type":"RAISED_BED"},
        {"type":"circle","item_id":"p","object_type":"SHRUB"}]}`,
    );
    expect(desktopSpeciesFor(unnamed, 'b', 'de')).toEqual({ speciesKey: '', speciesName: 'Hochbeet' });
    expect(desktopSpeciesFor(unnamed, 'b', 'en').speciesName).toBe('Raised Bed');
    expect(desktopSpeciesFor(unnamed, 'p', 'de')).toEqual({ speciesKey: '', speciesName: 'Strauch' });
    expect(desktopSpeciesFor(unnamed, 'x', 'de')).toEqual({ speciesKey: '', speciesName: '' });
  });
});
