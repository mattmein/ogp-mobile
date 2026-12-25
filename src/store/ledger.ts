/**
 * The desktop does not notice changes from outside: a plan that was open there while a
 * phone saved goes back without the phone's change at the next save. So each device keeps
 * what it has put into the file, and compares.
 */
import { recordId, sameEntry } from '../core/harvest';
import { isDict } from '../core/plan';
import type { HarvestEntry, HarvestOp } from '../core/types';

export interface LedgerItem {
  /** The entry's id. */
  id: string;
  targetId: string;
  speciesKey: string;
  speciesName: string;
  /** What this device wrote last; null: it deleted the entry. */
  entry: HarvestEntry | null;
  noteText: string;
  /** What the entry said earlier, latest last. */
  before: HarvestEntry[];
  /** ISO time of the last confirmation. */
  at: string;
}

/** A change of this device that the file does not show any more. */
export interface Undone {
  item: LedgerItem;
  current: HarvestEntry | null;
}

const LIMIT = 200;
const DAYS = 120;
const STATES = 5;

/** `confirmed` are changes seen in `text`, the content of the shared file. */
export function remember(
  ledger: LedgerItem[],
  confirmed: HarvestOp[],
  text: string,
  now: Date,
): LedgerItem[] {
  const items = new Map(ledger.map((item) => [item.id, item]));
  for (const op of confirmed) {
    const id = recordId(op);
    const old = items.get(id);
    const entry = op.type === 'delete' ? null : op.entry;
    const states = [...(old?.before ?? []), old?.entry, op.type === 'add' ? null : op.base];
    const before = states.filter((state) => !!state && !(entry && sameEntry(state, entry)));
    items.delete(id); // and to the end again
    items.set(id, {
      id,
      targetId: op.targetId,
      ...(op.type === 'add' ? { speciesKey: op.speciesKey, speciesName: op.speciesName } : speciesIn(text, op.targetId)),
      entry,
      noteText: op.type === 'delete' ? '' : op.noteText,
      before: (before as HarvestEntry[]).slice(-STATES),
      at: now.toISOString(),
    });
  }
  const oldest = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
  return [...items.values()].filter((item) => item.at >= oldest).slice(-LIMIT);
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
  entries: ReadonlyMap<string, HarvestEntry>,
  queued: ReadonlySet<string>,
): Undone[] {
  return ledger.flatMap((item) => {
    if (queued.has(item.id)) return [];
    const current = entries.get(item.id) ?? null;
    const isUndone = current
      ? item.before.some((state) => sameEntry(state, current))
      : item.entry !== null;
    return isUndone ? [{ item, current }] : [];
  });
}

/** The change once more, on top of what the file says now. */
export function redo({ item, current }: Undone): HarvestOp {
  const { targetId, speciesKey, speciesName, entry, noteText } = item;
  const opId = crypto.randomUUID();
  if (entry && current) return { type: 'edit', opId, targetId, entry, noteText, base: current };
  if (entry) return { type: 'add', opId, targetId, speciesKey, speciesName, entry, noteText };
  if (current) return { type: 'delete', opId, targetId, base: current };
  throw new Error('nothing to repeat');
}
