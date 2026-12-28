/**
 * What all kinds of entries have in common: how a plan's text is opened for
 * writing, and how single fields of a record change. Nothing is repaired: a file with an
 * odd shape stays as it is.
 */
import {
  jObject,
  JNumber,
  parseLossless,
  stringifyLossless,
  toValue,
  type JNode,
  type JObject,
} from './lossless';
import { isDict, isNewerVersion, PlanFormatError } from './plan';
import type { Op } from './types';

/** The text must not be written to. */
export class PlanWriteError extends PlanFormatError {
  constructor(readonly code: 'not-json' | 'not-a-plan' | 'newer-version' | 'bad-records') {
    super(code);
  }
}

/** How one kind of entry is found and changed in the file. */
export interface Book<O extends Op = Op, E = Extract<O, { type: 'add' }>['entry']> {
  read(record: Record<string, unknown>): E;
  /** What the file says about an entry: its keys and values. Nothing else counts as a change. */
  fields(entry: E): Fields;
  find(root: JObject, targetId: string, id: string): JObject | undefined;
  add(root: JObject, op: Extract<O, { type: 'add' }>): void;
  edit(root: JObject, record: JObject, op: Extract<O, { type: 'edit' }>): void;
  remove(root: JObject, targetId: string, record: JObject): void;
  ids(root: JObject): unknown[];
  /** Copies the records of `other` that are not `known`, each as it is. */
  adopt(root: JObject, other: JObject, known: Set<unknown>): void;
}

/** Undefined: the desktop leaves the key out. */
export type Fields = Record<string, JNode | undefined>;

export const str = (value: unknown): string => (typeof value === 'string' ? value : '');

const isSameNode = (a: JNode | undefined, b: JNode | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && stringifyLossless(a) === stringifyLossless(b));

export const isSameFields = (a: Fields, b: Fields): boolean =>
  Object.keys(a).every((key) => isSameNode(a[key], b[key]));

/** Writes only what differs: an untouched field keeps its spelling. */
export function changeFields(record: JObject, before: Fields, after: Fields): void {
  for (const [key, node] of Object.entries(after)) {
    if (isSameNode(before[key], node)) continue;
    if (node === undefined) record.delete(key);
    else record.set(key, node);
  }
}

export const asRecord = (record: JObject) => toValue(record) as Record<string, unknown>;

// -- the file ----------------------------------------------------------------------

export function childObject(parent: JObject, key: string): JObject | undefined {
  const node = parent.get(key);
  if (node === undefined || node instanceof Map) return node;
  throw new PlanWriteError('bad-records');
}

export function ensureObject(parent: JObject, key: string, create = (): JObject => new Map()): JObject {
  const node = childObject(parent, key) ?? create();
  parent.set(key, node);
  return node;
}

export function readRoot(text: string): JObject {
  let root: JNode;
  try {
    root = parseLossless(text);
  } catch {
    throw new PlanWriteError('not-json');
  }
  if (!(root instanceof Map) || !Array.isArray(root.get('objects'))) {
    throw new PlanWriteError('not-a-plan');
  }
  const version = root.get('version');
  // The desktop reads the version with str(), so a bare number counts as well.
  if (isNewerVersion(version instanceof JNumber ? version.lexeme : str(version))) {
    throw new PlanWriteError('newer-version');
  }
  childObject(root, 'harvest_logs');
  childObject(root, 'pest_disease_logs');
  childObject(root, 'garden_journal_notes');
  childObject(root, 'manual_tasks');
  childObject(root, 'task_states');
  return root;
}

// -- histories: {plant or bed: {target_id, records: [...]}} ----------------------------

export function recordsOf(history: JObject): JNode[] {
  const records = history.get('records') ?? [];
  if (Array.isArray(records)) return records;
  throw new PlanWriteError('bad-records');
}

const idOf = (record: JNode): JNode | undefined => (record instanceof Map ? record.get('id') : null);

export function findRecord(root: JObject, key: string, targetId: string, id: string): JObject | undefined {
  const logs = childObject(root, key);
  const history = logs && childObject(logs, targetId);
  return (history ? recordsOf(history) : []).find(
    (record): record is JObject => record instanceof Map && idOf(record) === id,
  );
}

/** Returns the history the record is in now. */
export function appendRecord(
  root: JObject,
  key: string,
  targetId: string,
  record: JNode,
  create = () => jObject({ target_id: targetId, records: [] }),
): JObject {
  const history = ensureObject(ensureObject(root, key), targetId, create);
  return history.set('records', [...recordsOf(history), record]);
}

export const recordIds = (root: JObject, key: string): unknown[] =>
  [...(childObject(root, key)?.values() ?? [])].flatMap((history) =>
    history instanceof Map ? recordsOf(history).map(idOf) : [],
  );

/** `taken` is called for every record that came over. */
export function adoptRecords(
  root: JObject,
  other: JObject,
  key: string,
  known: Set<unknown>,
  taken: (record: JObject) => void = () => {},
): void {
  for (const [targetId, history] of childObject(other, key) ?? []) {
    if (!(history instanceof Map)) continue;
    for (const record of recordsOf(history)) {
      const id = idOf(record);
      if (!(record instanceof Map) || typeof id !== 'string' || known.has(id)) continue;
      known.add(id);
      appendRecord(root, key, targetId, record, () => new Map(history).set('records', []));
      taken(record);
    }
  }
}

/** The records of these plants or beds, newest first; equal dates: the later added first. */
export function readRecords<E extends { date: string }>(
  logs: Record<string, unknown>,
  targetIds: Iterable<string>,
  read: (record: Record<string, unknown>) => E,
): { targetId: string; entry: E }[] {
  const rows: { targetId: string; entry: E }[] = [];
  for (const targetId of new Set(targetIds)) {
    const history = logs[targetId];
    if (!isDict(history) || !Array.isArray(history.records)) continue;
    for (const raw of history.records) {
      if (isDict(raw)) rows.push({ targetId, entry: read(raw) });
    }
  }
  return rows.reverse().sort((a, b) => compare(b.entry.date, a.entry.date));
}

export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
