/** The app's changes: replaying them onto a plan's text, and comparing two versions of a plan. */
import { entriesOf, harvestBook } from './harvest';
import { stringifyLossless } from './lossless';
import { noteBook, notesOf } from './notes';
import { isDict } from './plan';
import { asRecord, type Book, isSameFields, readRoot, str } from './records';
import { ownTaskBook, ownTasksOf, tickBook, ticksOf } from './tasks';
import { troubleBook, troublesOf } from './troubles';
import type { Entry, Op, OpResult, PlanModel, Tick } from './types';

export { PlanWriteError } from './records';

// Harvests first: the notes that belong to them come over with them.
const books = [harvestBook, troubleBook, noteBook, ownTaskBook, tickBook] as const;

/** The book of a kind takes the entries of this kind only, which the compiler cannot see here. */
const bookOf = (kind: Op['kind']): Book =>
  (kind ? byKind[kind] : harvestBook) as unknown as Book;
const byKind = { trouble: troubleBook, note: noteBook, task: ownTaskBook, tick: tickBook };

export const recordId = (op: Op): string => (op.type === 'delete' ? op.base.id : op.entry.id);

/** Do both say the same in the file? */
export function sameEntry(kind: Op['kind'], a: Entry, b: Entry): boolean {
  const { fields } = bookOf(kind);
  return isSameFields(fields(a), fields(b));
}

/** Every entry of a plan by its id. */
export function allEntries(plan: PlanModel): Map<string, Entry> {
  const entries: Entry[] = [
    ...entriesOf(plan.harvestLogs, Object.keys(plan.harvestLogs)).map(({ entry }) => entry),
    ...troublesOf(plan.pestLogs, Object.keys(plan.pestLogs)).map(({ entry }) => entry),
    ...notesOf(plan),
    ...ownTasksOf(plan),
    ...ticksOf(plan).values(),
  ];
  return new Map(entries.map((entry) => [entry.id, entry]));
}

/** Does the file already say what this change wants? */
function isDone(op: Op, current: Entry | null): boolean {
  if (op.type === 'delete') return current === null;
  if (current === null) return false;
  // A task that two people have ticked off is done, whoever was first.
  if (op.kind === 'tick') return (current as Tick).status === op.entry.status;
  return op.type === 'add' || sameEntry(op.kind, current, op.entry);
}

/**
 * Repeats the app's changes on the newest text of the plan. Everything else in the file
 * keeps its text, also `metadata.modified`: it names the desktop's last save (see
 * `desktopSave`). When no change was applied, `text` is the input itself. Throws
 * `PlanWriteError` for a text the app must not write to; without changes there is nothing
 * to refuse, so a plan of a newer desktop can still be shown.
 */
export function applyOps(text: string, ops: Op[]): { text: string; results: OpResult[] } {
  if (!ops.length) return { text, results: [] };
  const root = readRoot(text);

  const apply = (op: Op, index: number): OpResult => {
    const { opId, targetId, kind } = op;
    const book = bookOf(kind);
    const id = recordId(op);
    const record = book.find(root, targetId, id);
    const current = record ? book.read(asRecord(record)) : null;

    // Later changes to the same entry count, too: when the answer to an upload got lost,
    // the file already holds the end of the queue and its first step is no conflict.
    const done = ops
      .slice(index)
      .some((o) => o.targetId === targetId && recordId(o) === id && isDone(o, current));
    if (done) return { opId, outcome: 'already' };

    if (op.type === 'add') {
      book.add(root, op);
      return { opId, outcome: 'applied' };
    }
    if (!record || !current || (kind !== 'tick' && !sameEntry(kind, current, op.base))) {
      return { opId, outcome: 'conflict', current };
    }
    if (op.type === 'delete') book.remove(root, targetId, record);
    else book.edit(root, record, op);
    return { opId, outcome: 'applied' };
  };

  const results = ops.map(apply);
  const isChanged = results.some((result) => result.outcome === 'applied');
  return { text: isChanged ? stringifyLossless(root) : text, results };
}

// -- two versions of one plan --------------------------------------------------------

/**
 * Names the desktop save a text goes back to: the desktop writes the time in
 * microseconds with every save, and this app leaves it alone. Only when it starts a new
 * season, it adds the link to the old file without a new time. Two texts with the same
 * name differ in entries only. Null when the text does not say.
 */
export function desktopSave(text: string): string | null {
  const { metadata, linked_seasons: seasons } = JSON.parse(text) as Record<string, unknown>;
  const time = isDict(metadata) ? str(metadata.modified) : '';
  if (!time) return null;
  return seasons ? `${time} ${JSON.stringify(seasons)}` : time;
}

/** `text` with the entries that `others` have and `before` did not, each as it is. */
export function adoptEntries(text: string, before: string, others: string[]): string {
  const root = readRoot(text);
  const start = readRoot(before);
  let isChanged = false;
  const rest = others.map(readRoot);
  for (const book of books) {
    const known = new Set([...book.ids(start), ...book.ids(root)]);
    const count = known.size;
    for (const other of rest) book.adopt(root, other, known);
    isChanged ||= known.size > count;
  }
  return isChanged ? stringifyLossless(root) : text;
}
