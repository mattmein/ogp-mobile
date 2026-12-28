import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adoptEntries, allEntries, applyOps, PlanWriteError } from '../src/core/changes';
import { targetLabel } from '../src/core/names';
import { notesOf } from '../src/core/notes';
import { parsePlan } from '../src/core/plan';
import { troublesOf } from '../src/core/troubles';
import type { HarvestOp, NoteEntry, NoteOp, Op, TroubleEntry, TroubleOp } from '../src/core/types';
import { noteRows, placeOn, troubleRows } from '../src/ui/journal';

type Dict = Record<string, any>;
interface Golden {
  plan: string;
  target: string;
  trouble_add: Dict;
  trouble_edit: Dict;
  trouble_delete: Dict;
  note_add: Dict;
  note_edit: Dict;
  note_delete: Dict;
}
const read = (name: string) => readFileSync(new URL(`./fixtures/plans/${name}.ogp`, import.meta.url), 'utf8');
const golden: Golden[] = JSON.parse(
  readFileSync(new URL('./fixtures/golden/records.json', import.meta.url), 'utf8'),
);

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const trouble = (over: Partial<TroubleEntry> = {}): TroubleEntry => ({
  id: uid(720),
  date: '2026-07-01',
  what: 'disease',
  name: 'Mehltau',
  severity: 'medium',
  treatment: 'Milch 1:9',
  notes: 'Zeile 1\nZeile 2',
  resolved: false,
  photo: 'pest_photos/ab_1.jpg',
  ...over,
});
const note = (over: Partial<NoteEntry> = {}): NoteEntry => ({
  id: uid(730),
  date: '2026-07-02',
  text: 'Erste Hummeln\nam Salbei',
  photo: 'journal_photos/cd_1.jpg',
  x: 120.5,
  y: 80,
  pinId: uid(731),
  ...over,
});
let count = 0;
const change = <E extends { id: string }>(before: E | null, after: E | null) => {
  const opId = `op-${++count}`;
  if (before && after) return { type: 'edit', opId, base: before, entry: after } as const;
  if (after) return { type: 'add', opId, entry: after } as const;
  if (before) return { type: 'delete', opId, base: before } as const;
  throw new Error('nothing');
};
const troubleOp = (targetId: string, before: TroubleEntry | null, after: TroubleEntry | null): TroubleOp => ({
  kind: 'trouble',
  targetId,
  ...change(before, after),
});
const noteOp = (before: NoteEntry | null, after: NoteEntry | null): NoteOp => ({
  kind: 'note',
  targetId: uid(730),
  ...change(before, after),
});
const outcomes = (result: ReturnType<typeof applyOps>) => result.results.map((r) => r.outcome);

/** What the desktop would write: the order in its stack is not this app's business. */
const written = (text: string): Dict => {
  const plan = JSON.parse(text) as Dict;
  return {
    pest_disease_logs: plan.pest_disease_logs ?? null,
    garden_journal_notes: plan.garden_journal_notes ?? null,
    pins: plan.objects.filter((o: Dict) => o.type === 'journal_pin'),
  };
};
const expected = (state: Dict): Dict => ({
  ...state,
  pins: state.pins.map(({ stack_order, ...pin }: Dict) => pin),
});
const without = (text: string) => {
  const { pest_disease_logs, garden_journal_notes, objects, ...rest } = JSON.parse(text) as Dict;
  return { ...rest, objects: objects.filter((o: Dict) => o.type !== 'journal_pin') };
};

describe('like the desktop commands', () => {
  for (const g of golden) {
    it(`pests, diseases and notes in ${g.plan}`, () => {
      const start = read(g.plan);
      const second = trouble({
        date: '2026-07-09', what: 'pest', name: '', severity: 'high', treatment: '', notes: '', resolved: true, photo: null,
      });
      const other = note({ date: '2026-07-03', text: 'Hummeln', photo: null });
      const steps: [Op, keyof Golden][] = [
        [troubleOp(g.target, null, trouble()), 'trouble_add'],
        [troubleOp(g.target, trouble(), second), 'trouble_edit'],
        [troubleOp(g.target, second, null), 'trouble_delete'],
        [noteOp(null, note()), 'note_add'],
        [noteOp(note(), other), 'note_edit'],
        [noteOp(other, null), 'note_delete'],
      ];
      let text = start;
      for (const [op, state] of steps) {
        const result = applyOps(text, [op]);
        expect(outcomes(result)).toEqual(['applied']);
        text = result.text;
        // The same keys in the same order, too.
        expect(JSON.stringify(written(text)), state).toBe(JSON.stringify(expected(g[state] as Dict)));
        expect(without(text)).toEqual(without(start));
        // Once more, because the answer to the upload got lost.
        const again = applyOps(text, [op]);
        expect(outcomes(again)).toEqual(['already']);
        expect(again.text).toBe(text);
      }
    });
  }
});

describe('changes to one plan', () => {
  const start = read('edge-cases');
  const [first] = golden;
  const target = first?.target ?? '';

  it('keeps harvests of an older app, which have no kind', () => {
    const op: HarvestOp = {
      type: 'add', opId: 'old', targetId: target, speciesKey: '', speciesName: '', noteText: 'n',
      entry: { id: uid(700), date: '2026-07-01', quantity: 1, unit: 'kg', quality: '', notes: '', journalNoteId: uid(701) },
    };
    const { text } = applyOps(start, [op, troubleOp(target, null, trouble()), noteOp(null, note())]);
    expect([...allEntries(parsePlan(text)).keys()]).toEqual(expect.arrayContaining([uid(700), uid(720), uid(730)]));
    // The note of a harvest is no note of the gardener.
    expect(notesOf(parsePlan(text)).map(({ id }) => id)).toEqual([uid(730)]);
  });

  it('asks when somebody else has changed the entry', () => {
    const { text } = applyOps(start, [troubleOp(target, null, trouble({ severity: 'high' })), noteOp(null, note({ text: 'anders' }))]);
    const result = applyOps(text, [
      troubleOp(target, trouble(), trouble({ resolved: true })),
      noteOp(note(), null),
      troubleOp(target, trouble({ id: 'gone' }), trouble({ id: 'gone', name: 'x' })),
    ]);
    expect(result.results).toMatchObject([
      { outcome: 'conflict', current: { severity: 'high' } },
      { outcome: 'conflict', current: { text: 'anders' } },
      { outcome: 'conflict', current: null },
    ]);
    expect(result.text).toBe(text);
  });

  it('does not mind a pin that was moved at the desktop', () => {
    const plan = JSON.parse(applyOps(start, [noteOp(null, note())]).text) as Dict;
    plan.garden_journal_notes[uid(730)].scene_x = 7;
    plan.objects.at(-1).x = 7;
    const result = applyOps(JSON.stringify(plan), [noteOp(note(), note({ text: 'neu' }))]);
    expect(outcomes(result)).toEqual(['applied']);
    expect(notesOf(parsePlan(result.text))).toMatchObject([{ text: 'neu', x: 7 }]);
  });

  it('keeps what it does not know, and leaves other fields as they are spelled', () => {
    const plan = JSON.parse(start) as Dict;
    plan.pest_disease_logs = {
      [target]: { target_id: target, mood: 1, records: [{ id: uid(720), date: '2026-07-01', name: 'Mehltau', future: [1.5] }] },
    };
    const text = JSON.stringify(plan);
    const [row] = troublesOf(parsePlan(text).pestLogs, [target]);
    if (!row) throw new Error('not read');
    const result = applyOps(text, [troubleOp(target, row.entry, { ...row.entry, resolved: true })]);
    expect((JSON.parse(result.text) as Dict).pest_disease_logs[target]).toEqual({
      target_id: target,
      mood: 1,
      records: [{ id: uid(720), date: '2026-07-01', name: 'Mehltau', future: [1.5], resolved: true }],
    });
  });

  it('puts a pin on a layer that can be seen and changed', () => {
    const layersOf = (layers: unknown) => {
      const plan = { ...(JSON.parse(start) as Dict), layers };
      const text = applyOps(JSON.stringify(plan), [noteOp(null, note())]).text;
      return written(text).pins[0].layer_id;
    };
    const hidden = { id: 'a', visible: false };
    const locked = { id: 'b', locked: true };
    expect(layersOf([hidden, locked, { id: 'c', visible: true, locked: false }])).toBe('c');
    expect(layersOf([hidden, locked])).toBe('a');
    expect(layersOf(undefined)).toBeUndefined();
  });

  it('refuses to write into something odd', () => {
    for (const odd of [{ pest_disease_logs: [] }, { garden_journal_notes: 3 }, { pest_disease_logs: { [target]: { records: {} } } }]) {
      const text = JSON.stringify({ ...(JSON.parse(start) as Dict), ...odd });
      expect(() => applyOps(text, [troubleOp(target, null, trouble()), noteOp(null, note())])).toThrow(PlanWriteError);
    }
  });

  it('brings the new entries of two versions together', () => {
    const mine = applyOps(start, [troubleOp(target, null, trouble())]).text;
    const theirs = applyOps(start, [
      troubleOp(target, null, trouble({ id: uid(721), name: 'Rost' })),
      noteOp(null, note()),
    ]).text;
    const text = adoptEntries(mine, start, [theirs]);
    const { pestLogs } = parsePlan(text);
    expect(troublesOf(pestLogs, [target]).map(({ entry }) => entry.name).sort()).toEqual(['Mehltau', 'Rost']);
    expect(notesOf(parsePlan(text))).toMatchObject([{ id: uid(730), pinId: uid(731) }]);
    expect(adoptEntries(text, start, [theirs, mine])).toBe(text);
    // Deleted on purpose after `before`: it does not come back.
    expect(adoptEntries(start, theirs, [theirs])).toBe(start);
  });
});

describe('the journal', () => {
  const plan = parsePlan(read('raised-bed.de'));
  const bed = plan.beds.find(({ plantIds }) => plantIds.length > 2);
  const plant = plan.plantById.get(bed?.plantIds[0] ?? '');
  if (!bed || !plant) throw new Error('no bed');

  const withNotes = (...notes: NoteEntry[]) =>
    parsePlan(applyOps(read('raised-bed.de'), notes.map((entry) => ({ kind: 'note', targetId: entry.id, ...change(null, entry) }) as NoteOp)).text);

  it('puts a note on the thing it is about, and finds it there again', () => {
    for (const id of [bed.id, plant.id]) {
      const at = placeOn(plan, id);
      if (!at) throw new Error('no place');
      const shown = withNotes(note(at));
      const [row] = noteRows(shown, 'de', null);
      expect(row?.place).toBe(targetLabel(plan, id, 'de'));
      // One bed shows its own notes and those of its plants.
      expect(noteRows(shown, 'de', bed.id)).toHaveLength(1);
      expect(noteRows(shown, 'de', 'another')).toHaveLength(0);
    }
    expect(placeOn(plan, 'nothing')).toBeNull();
  });

  it('lists the newest first, and says which ones the desktop keeps', () => {
    const text = applyOps(read('raised-bed.de'), [noteOp(null, note({ x: -5000, y: -5000 }))]).text;
    const file = JSON.parse(text) as Dict;
    const pin = file.objects.pop();
    file.objects.push({ type: 'group', item_id: 'g', layer_id: file.layers[0].id, children: [pin] });
    file.garden_journal_notes.late = { id: 'late', date: '2027-01-01', text: 'ohne Nadel' };
    const rows = noteRows(parsePlan(JSON.stringify(file)), 'de', null);
    expect(rows.map(({ note: n, place }) => [n.id, n.isFixed, n.pinId, place])).toEqual([
      ['late', false, null, ''],
      [uid(730), true, uid(731), ''],
    ]);
    file.layers[0].visible = false;
    expect(noteRows(parsePlan(JSON.stringify(file)), 'de', null)[1]?.note.isHidden).toBe(true);
  });

  it('shows the troubles of a bed with those of its plants', () => {
    const text = applyOps(read('raised-bed.de'), [
      troubleOp(bed.id, null, trouble()),
      troubleOp(plant.id, null, trouble({ id: uid(721), date: '2026-08-01' })),
      troubleOp('no-longer-there', null, trouble({ id: uid(722) })),
    ]).text;
    const shown = parsePlan(text);
    expect(troubleRows(shown, 'de', bed.id).map(({ entry }) => entry.id)).toEqual([uid(721), uid(720)]);
    expect(troubleRows(shown, 'de', plant.id).map(({ entry }) => entry.id)).toEqual([uid(721)]);
    expect(troubleRows(shown, 'de', null).find(({ entry }) => entry.id === uid(722))?.place).toBe('');
  });
});
