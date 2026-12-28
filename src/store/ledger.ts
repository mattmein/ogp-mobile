/**
 * The desktop does not notice changes from outside: a plan that was open there while a
 * phone saved goes back without the phone's change at the next save. So each device keeps
 * what it has put into the file, and compares.
 */
import { recordId, sameEntry } from '../core/changes';
import { isDict } from '../core/plan';
import type { Entry, Op } from '../core/types';

export interface LedgerItem {
  /** Missing for a harvest, as in `Op`. */
  kind?: Op['kind'];
  /** The entry's id. */
  id: string;
  targetId: string;
  /** This and the next one: harvests only, else empty. */
  speciesKey: string;
  speciesName: string;
  /** What this device wrote last; null: it deleted the entry. */
  entry: Entry | null;
  noteText: string;
  /** What the entry said earlier, latest last. */
  before: Entry[];
  /** ISO time of the last confirmation. */
  at: string;
}

/** A change of this device that the file does not show any more. */
export interface Undone {
  item: LedgerItem;
  current: Entry | null;
}

const LIMIT = 200;
const DAYS = 120;
const STATES = 5;

/** `confirmed` are changes seen in `text`, the content of the shared file. */
export function remember(
  ledger: LedgerItem[],
  confirmed: Op[],
  text: string,
  now: Date,
): LedgerItem[] {
  const items = new Map(ledger.map((item) => [item.id, item]));
  for (const op of confirmed) {
    const id = recordId(op);
    const old = items.get(id);
    const entry = op.type === 'delete' ? null : op.entry;
    const states = [...(old?.before ?? []), old?.entry, op.type === 'add' ? null : op.base];
    const before = states.filter(
      (state) => !!state && !(entry && sameEntry(op.kind, state, entry)),
    );
    items.delete(id); // and to the end again
    items.set(id, {
      ...(op.kind ? { kind: op.kind } : {}),
      id,
      targetId: op.targetId,
      ...wordsOf(op, text),
      entry,
      before: (before as Entry[]).slice(-STATES),
      at: now.toISOString(),
    });
  }
  const oldest = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
  return [...items.values()].filter((item) => item.at >= oldest).slice(-LIMIT);
}

/** What a harvest writes beside its entry. */
function wordsOf(op: Op, text: string): Pick<LedgerItem, 'speciesKey' | 'speciesName' | 'noteText'> {
  if (op.kind) return { speciesKey: '', speciesName: '', noteText: '' };
  const { speciesKey, speciesName } = op.type === 'add' ? op : speciesIn(text, op.targetId);
  return { speciesKey, speciesName, noteText: op.type === 'delete' ? '' : op.noteText };
}

function speciesIn(text: string, targetId: string): { speciesKey: string; speciesName: string } {
  const { harvest_logs: logs } = JSON.parse(text) as Record<string, unknown>;
  const history = isDict(logs) ? logs[targetId] : null;
  const { species_key: key, species_name: name } = isDict(history) ? history : {};
  return { speciesKey: String(key ?? ''), speciesName: String(name ?? '') };
}

/**
 * An entry that is gone, or says again what it said before this device changed it. Any
 * other content is somebody's later change and stands.
 */
export function findUndone(
  ledger: LedgerItem[],
  entries: ReadonlyMap<string, Entry>,
  queued: ReadonlySet<string>,
): Undone[] {
  return ledger.flatMap((item) => {
    if (queued.has(item.id)) return [];
    const current = entries.get(item.id) ?? null;
    const isUndone = current
      ? item.before.some((state) => sameEntry(item.kind, state, current))
      : item.entry !== null;
    return isUndone ? [{ item, current }] : [];
  });
}

/** The change once more, on top of what the file says now. */
export function redo({ item, current }: Undone): Op {
  const { kind, targetId, speciesKey, speciesName, entry, noteText } = item;
  const opId = crypto.randomUUID();
  if (!entry && !current) throw new Error('nothing to repeat');
  const change = !entry
    ? { type: 'delete', base: current }
    : current && kind !== 'tick'
      ? { type: 'edit', entry, base: current }
      : { type: 'add', entry };
  if (kind) return { kind, opId, targetId, ...change } as Op;
  const words = change.type === 'add' ? { speciesKey, speciesName, noteText } : entry ? { noteText } : {};
  return { opId, targetId, ...change, ...words } as Op;
}
