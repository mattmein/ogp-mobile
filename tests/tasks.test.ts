import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tasksForYear, tasksInMonth } from '../src/core/calendar';
import { adoptEntries, allEntries, applyOps, PlanWriteError } from '../src/core/changes';
import { parsePlan } from '../src/core/plan';
import { lateTasks, ownTasksOf, statusOf, tickId, ticksOf } from '../src/core/tasks';
import type { Op, OwnTask, OwnTaskOp, Tick, TickOp } from '../src/core/types';
import { translator } from '../src/i18n';
import { findUndone, redo, remember } from '../src/store/ledger';
import { monthTasks, readTicks, taskName, tickText } from '../src/ui/tasks';

type Dict = Record<string, any>;
type State = { manual_tasks: Dict | null; task_states: Dict | null; task_completions: string[] | null };
interface Golden {
  plans: ({ plan: string; bed: string | null } & Record<string, State>)[];
  old: { task_completions: string[]; task_states: Dict; read: Dict };
  status: [Dict | null, string, string][];
  overdue: Record<string, Record<string, string[]>>;
}
const read = (name: string) => readFileSync(new URL(`./fixtures/plans/${name}.ogp`, import.meta.url), 'utf8');
const golden: Golden = JSON.parse(
  readFileSync(new URL('./fixtures/golden/tasks.json', import.meta.url), 'utf8'),
);

const OWN = '00000000-0000-4000-8000-000000000740';
const SOW = 'daucus carota:direct_sow:2027';
const task = (over: Partial<OwnTask> = {}): OwnTask => ({
  id: OWN,
  date: '2027-07-12',
  title: 'Netz über die Möhren',
  notes: 'Zeile 1\nZeile 2',
  bedId: null,
  ...over,
});
const done = (taskId: string, doneDate: string | null): Tick => ({
  id: tickId(taskId),
  status: 'done',
  doneDate,
  snoozeUntil: null,
});
let count = 0;
const taskOp = (before: OwnTask | null, after: OwnTask | null): OwnTaskOp => {
  const op = { kind: 'task', opId: `op-${++count}`, targetId: (after ?? before)?.id ?? '' } as const;
  if (before && after) return { ...op, type: 'edit', base: before, entry: after };
  if (after) return { ...op, type: 'add', entry: after };
  if (before) return { ...op, type: 'delete', base: before };
  throw new Error('nothing');
};
const tick = (taskId: string, doneDate: string): TickOp => ({
  kind: 'tick', opId: `op-${++count}`, targetId: taskId, type: 'add', entry: done(taskId, doneDate),
});
const open = (taskId: string, base = done(taskId, null)): TickOp => ({
  kind: 'tick', opId: `op-${++count}`, targetId: taskId, type: 'delete', base,
});
const outcomes = (result: ReturnType<typeof applyOps>) => result.results.map((r) => r.outcome);
const written = (text: string): State => {
  const plan = JSON.parse(text) as Dict;
  return {
    manual_tasks: plan.manual_tasks ?? null,
    task_states: plan.task_states ?? null,
    task_completions: plan.task_completions ?? null,
  };
};
const without = (text: string) => {
  const { manual_tasks, task_states, task_completions, ...rest } = JSON.parse(text) as Dict;
  return rest;
};
const withKeys = (name: string, keys: Dict) => JSON.stringify({ ...(JSON.parse(read(name)) as Dict), ...keys });

describe('like the desktop commands', () => {
  for (const g of golden.plans) {
    it(`own tasks and ticks in ${g.plan}`, () => {
      const start = read(g.plan);
      const first = task({ bedId: g.bed });
      const second = task({ date: '', title: 'Netz', notes: '' });
      /** Only the desktop can put a task off. */
      const snooze = (text: string) =>
        JSON.stringify({ ...(JSON.parse(text) as Dict), task_states: g.snooze?.task_states, task_completions: undefined });
      const steps: [string, Op | typeof snooze][] = [
        ['add', taskOp(null, first)],
        ['edit', taskOp(first, second)],
        ['done', tick(OWN, '2027-07-13')],
        ['done_too', tick(SOW, '2027-07-14')],
        ['reopen', open(OWN)],
        ['snooze', snooze],
        ['done_again', tick(SOW, '2027-07-15')],
        ['reopen_too', open(SOW)],
        ['delete', taskOp(second, null)],
      ];
      let text = start;
      for (const [name, step] of steps) {
        if (typeof step === 'function') {
          text = step(text);
          continue;
        }
        const result = applyOps(text, [step]);
        expect(outcomes(result), name).toEqual(['applied']);
        text = result.text;
        // The same keys in the same order, too.
        expect(JSON.stringify(written(text)), name).toBe(JSON.stringify(g[name]));
        expect(without(text)).toEqual(without(start));
        // Once more, because the answer to the upload got lost.
        const again = applyOps(text, [step]);
        expect(outcomes(again)).toEqual(['already']);
        expect(again.text).toBe(text);
      }
    });
  }

  it('reads what an old plan knows to be done', () => {
    const { read: states, ...keys } = golden.old;
    const ticks = ticksOf(parsePlan(withKeys('edge-cases', keys)));
    const asWritten = Object.fromEntries(
      [...ticks].map(([id, { status, doneDate, snoozeUntil }]) => [
        id,
        { status, ...(doneDate && { done_date: doneDate }), ...(snoozeUntil && { snooze_until: snoozeUntil }) },
      ]),
    );
    expect(asWritten).toEqual(states);
  });

  it('knows what is open, done, put off or dismissed', () => {
    for (const [state, today, expected] of golden.status) {
      const plan = parsePlan(withKeys('edge-cases', { task_states: state ? { x: state } : {} }));
      const status = statusOf(ticksOf(plan).get('x'), today);
      // The desktop hides what has been done for a week; here it stays in its month.
      expect(status, JSON.stringify(state)).toBe(expected === 'archived' ? 'done' : expected);
    }
  });

  it('calls the same work overdue', () => {
    let compared = 0;
    for (const [name, days] of Object.entries(golden.overdue)) {
      const plan = parsePlan(read(name));
      for (let n = 0; n < 365; n += 9) {
        const day = new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10);
        const ids = lateTasks(plan, day).map(({ id }) => id).sort();
        // Ours: a plant that is dug up is not harvested late because one with an own period stays.
        const isDugUp = (id: string) => name === 'seasons' && id === 'rheum rhabarbarum:harvest:2026';
        expect(ids, `${name} ${day}`).toEqual((days[day] ?? []).filter((id) => !isDugUp(id)).sort());
        compared += ids.length;
      }
    }
    expect(compared).toBeGreaterThan(300);
  });
});

describe('changes to one plan', () => {
  const start = read('edge-cases');

  it('opens a task again that only the old list knows', () => {
    const old = withKeys('edge-cases', { task_completions: ['a:harvest:2026', SOW] });
    const result = applyOps(old, [open(SOW)]);
    expect(outcomes(result)).toEqual(['applied']);
    expect(written(result.text)).toEqual({ manual_tasks: null, task_states: null, task_completions: ['a:harvest:2026'] });
    expect(outcomes(applyOps(old, [tick(SOW, '2027-05-01')]))).toEqual(['already']);
  });

  it('asks nobody when two people tick off the same task', () => {
    const { text } = applyOps(start, [tick(SOW, '2027-04-01')]);
    const result = applyOps(text, [tick(SOW, '2027-04-03')]);
    expect(outcomes(result)).toEqual(['already']);
    expect(result.text).toBe(text);
    // Nor when it was put off in the meantime.
    const later = withKeys('edge-cases', { task_states: { [SOW]: { status: 'open', snooze_until: '2027-05-01' } } });
    const ticked = applyOps(later, [tick(SOW, '2027-04-03')]);
    expect(outcomes(ticked)).toEqual(['applied']);
    expect(written(ticked.text).task_states).toEqual({ [SOW]: { status: 'done', done_date: '2027-04-03' } });
  });

  it('takes a tick back within one queue', () => {
    const queue = [tick(SOW, '2027-04-01'), open(SOW), tick(SOW, '2027-04-02')];
    const result = applyOps(start, queue);
    expect(written(result.text).task_states).toEqual({ [SOW]: { status: 'done', done_date: '2027-04-02' } });
    expect(outcomes(applyOps(result.text, queue))).toEqual(['already', 'already', 'already']);
    expect(applyOps(start, queue.slice(0, 2)).text).toBe(start);
  });

  it('asks when somebody else has changed an own task', () => {
    const { text } = applyOps(start, [taskOp(null, task({ title: 'anders' }))]);
    const result = applyOps(text, [taskOp(task(), task({ date: '' })), taskOp(task({ id: 'gone' }), task({ id: 'gone', title: 'x' }))]);
    expect(result.results).toMatchObject([
      { outcome: 'conflict', current: { title: 'anders' } },
      { outcome: 'conflict', current: null },
    ]);
    expect(result.text).toBe(text);
  });

  it('keeps an own task and its tick apart, and what it does not know', () => {
    const plan = withKeys('edge-cases', {
      manual_tasks: { [OWN]: { id: OWN, date: '2027-07-12', title: 'Netz', repeat: 1.5 } },
      task_states: { other: { status: 'done', done_date: '2027-01-01', by: 'x' } },
    });
    const before = task({ title: 'Netz', notes: '' });
    const { text } = applyOps(plan, [tick(OWN, '2027-07-13'), taskOp(before, { ...before, title: 'Neu' })]);
    expect(written(text)).toEqual({
      manual_tasks: { [OWN]: { id: OWN, date: '2027-07-12', title: 'Neu', repeat: 1.5 } },
      task_states: {
        other: { status: 'done', done_date: '2027-01-01', by: 'x' },
        [OWN]: { status: 'done', done_date: '2027-07-13' },
      },
      task_completions: [OWN],
    });
    const entries = allEntries(parsePlan(text));
    expect(entries.get(OWN)).toMatchObject({ title: 'Neu' });
    expect(entries.get(tickId(OWN))).toEqual(done(OWN, '2027-07-13'));
  });

  it('refuses to write into something odd', () => {
    for (const odd of [{ manual_tasks: [] }, { task_states: 3 }, { task_completions: {} }]) {
      expect(() => applyOps(withKeys('edge-cases', odd), [tick(SOW, '2027-04-01')])).toThrow(PlanWriteError);
    }
  });

  it('brings the tasks and ticks of two versions together', () => {
    const mine = applyOps(start, [taskOp(null, task()), tick(OWN, '2027-07-13')]).text;
    const theirs = applyOps(start, [taskOp(null, task({ id: 'their', title: 'Kompost' })), tick(SOW, '2027-07-14')]).text;
    const text = adoptEntries(mine, start, [theirs]);
    expect(ownTasksOf(parsePlan(text)).map(({ title }) => title).sort()).toEqual(['Kompost', 'Netz über die Möhren']);
    expect(Object.keys(written(text).task_states ?? {}).sort()).toEqual([OWN, SOW]);
    expect(written(text).task_completions).toEqual([OWN, SOW]);
    expect(adoptEntries(text, start, [theirs, mine])).toBe(text);
    // Opened again on purpose after `before`: it does not come back.
    expect(adoptEntries(start, theirs, [theirs])).toBe(start);
  });
});

describe('what the desktop has overwritten', () => {
  const start = read('edge-cases');
  const ledgerOf = (...ops: Op[]) => ops.reduce((all, op) => remember(all, [op], start, new Date('2027-07-15T10:00:00Z')), [] as ReturnType<typeof remember>);
  const undone = (ledger: ReturnType<typeof ledgerOf>, text: string) =>
    findUndone(ledger, allEntries(parsePlan(text)), new Set());

  it('is noticed and can be repeated', () => {
    const ops = [taskOp(null, task()), tick(OWN, '2027-07-13'), tick(SOW, '2027-07-14')];
    const { text } = applyOps(start, ops);
    const ledger = ledgerOf(...ops);
    expect(undone(ledger, text)).toEqual([]);
    const lost = undone(ledger, start);
    expect(lost.map(({ item }) => [item.kind, item.targetId])).toEqual([['task', OWN], ['tick', OWN], ['tick', SOW]]);
    expect(applyOps(start, lost.map(redo)).text).toBe(text);
  });

  it('is told from a task that somebody else has done since', () => {
    const ledger = ledgerOf(tick(SOW, '2027-07-13'), open(SOW, done(SOW, '2027-07-13')));
    expect(undone(ledger, start)).toEqual([]);
    const back = applyOps(start, [tick(SOW, '2027-07-13')]).text;
    expect(undone(ledger, back).map(redo)).toMatchObject([{ kind: 'tick', type: 'delete', targetId: SOW }]);
    expect(undone(ledger, applyOps(start, [tick(SOW, '2027-07-20')]).text)).toEqual([]);
  });
});

describe('the tasks of a month', () => {
  const today = '2027-04-28';
  const month = { year: 2027, month: 4 };
  const shown = (keys: Dict, at = month, bedId: string | null = null, day = today) => {
    const plan = parsePlan(withKeys('edge-cases', keys));
    const work = tasksInMonth(tasksForYear(plan, at.year, bedId), at.year, at.month);
    return monthTasks(plan, work, at, day, bedId, readTicks(plan, day));
  };
  const own = (...tasks: Partial<OwnTask>[]) => ({
    manual_tasks: Object.fromEntries(
      tasks.map(({ id = OWN, date = '', title = '', bedId }) => [id, { id, date, title, ...(bedId && { bed_id: bedId }) }]),
    ),
  });
  const ids = (list: { id: string }[]) => list.map(({ id }) => id);

  it('puts what is late first, and only once', () => {
    const { late, work } = shown({});
    expect(ids(late.work)).toEqual(['anethum graveolens:direct_sow:2027']);
    expect(ids(work)).not.toContain('anethum graveolens:direct_sow:2027');
    // Another month shows all its work, also when it is over.
    expect(shown({}, { year: 2027, month: 3 }).late).toEqual({ own: [], work: [] });
  });

  it('leaves out what is dismissed, and shows what is done in its month', () => {
    const id = 'anethum graveolens:direct_sow:2027';
    const states = (state: Dict) => ({ task_states: { [id]: state } });
    const earlier = shown(states({ status: 'done', done_date: '2027-04-20' }));
    expect(ids(earlier.late.work)).toEqual([]);
    expect(ids(earlier.work)).toContain(id);
    // Ticked off just now: it stays where the finger was.
    expect(ids(shown(states({ status: 'done', done_date: today })).late.work)).toEqual([id]);
    const gone = shown(states({ status: 'dismissed' }));
    expect(ids([...gone.late.work, ...gone.work])).not.toContain(id);
    const later = shown(states({ status: 'open', snooze_until: '2027-05-05' }));
    expect(ids(later.late.work)).toEqual([]);
    expect(ids(later.work)).toContain(id);
  });

  it('has a place for every own task', () => {
    const keys = own(
      { id: 'old', date: '2026-11-01' },
      { id: 'soon', date: '2027-04-30' },
      { id: 'some day' },
      { id: 'june', date: '2027-06-10' },
    );
    expect(ids(shown(keys).late.own)).toEqual(['old']);
    expect(ids(shown(keys).own)).toEqual(['soon', 'some day']);
    expect(ids(shown(keys, { year: 2027, month: 6 }).own)).toEqual(['june']);
    expect(ids(shown(keys, { year: 2026, month: 11 }).own)).toEqual(['old']);
    // Without a date: once done, in the month it was done.
    const states = { task_states: { 'some day': { status: 'done', done_date: '2027-03-02' } } };
    expect(ids(shown({ ...keys, ...states }).own)).toEqual(['soon']);
    expect(ids(shown({ ...keys, ...states }, { year: 2027, month: 3 }).own)).toEqual(['some day']);
  });

  it('shows one bed its own tasks only', () => {
    const bed = '00000000-0000-4000-8000-000000000008';
    const keys = own({ id: 'here', bedId: bed, date: '2027-04-30' }, { id: 'elsewhere', date: '2027-04-30' });
    expect(ids(shown(keys, month, bed).own)).toEqual(['here']);
  });
});

describe('names and states in words', () => {
  const plan = parsePlan(withKeys('edge-cases', { manual_tasks: { [OWN]: { id: OWN, title: 'Netz' } } }));
  it('names a task by its id', () => {
    expect(taskName(plan, SOW, 'de')).toBe('Karotte: Direkt säen');
    expect(taskName(plan, 'eigene:42:harvest:2027', 'en')).toBe('Basil: Harvest');
    const [entry] = plan.succession;
    expect(taskName(plan, `succession:clear:${entry?.bedId}:${entry?.id}`, 'de')).toBe('Spinat: Abräumen (Anbaufolge)');
    expect(taskName(plan, OWN, 'de')).toBe('Netz');
    expect(taskName(plan, 'soil_mismatch:x', 'de')).toBe('');
  });

  it('says since when', () => {
    const t = translator('de');
    expect(tickText(done('x', '2027-07-10'), 'de', t)).toBe('erledigt am 10. Juli 2027');
    expect(tickText(done('x', null), 'de', t)).toBe('erledigt');
    expect(tickText(null, 'de', t)).toBe('offen');
    expect(tickText({ ...done('x', null), status: 'open', snoozeUntil: '2027-08-01' }, 'de', t)).toBe('zurückgestellt bis 1. Aug. 2027');
  });
});
