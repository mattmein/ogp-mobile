/** Harvest entries: reading them, and replaying the app's changes onto a plan's text. */
import type { HarvestEntry, HarvestOp, Lang, OpResult, PlanModel } from './types';
import {
  jObject,
  JNumber,
  parseLossless,
  pyFloat,
  stringifyLossless,
  toValue,
  type JNode,
  type JObject,
} from './lossless';
import { typeLabel } from './names';
import { isDict, isNewerVersion, PlanFormatError } from './plan';

// -- words -----------------------------------------------------------------------

/** What the desktop offers. The key is stored; only the label is translated. */
export const UNITS = ['kg', 'g', 'lb', 'oz', 'pcs', 'bunch', 'L'] as const;

const GERMAN_UNITS = new Map([
  ['pcs', 'Stk.'],
  ['bunch', 'Bund'],
  ['L', 'l'],
]);

export function unitLabel(unit: string, lang: Lang): string {
  return (lang === 'de' && GERMAN_UNITS.get(unit)) || unit;
}

/** At most three decimals and no group separator: "1.234" must never be ambiguous. */
export function formatQuantity(value: number, lang: Lang): string {
  const trimmed = value.toFixed(3).replace(/\.?0+$/, '');
  return lang === 'de' ? trimmed.replace('.', ',') : trimmed;
}

/** Desktop: core/commands._harvest_note_text. */
export function harvestNoteText(
  entry: Pick<HarvestEntry, 'quantity' | 'unit'>,
  speciesName: string,
  lang: Lang,
): string {
  const amount = `${formatQuantity(entry.quantity, lang)} ${unitLabel(entry.unit, lang)}`;
  if (lang === 'de') return `${amount} ${speciesName ? `${speciesName} ` : ''}geerntet`;
  return `Harvested ${amount}${speciesName ? ` of ${speciesName}` : ''}`;
}

// -- reading ---------------------------------------------------------------------

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Desktop: HarvestRecord.from_dict — a missing or odd field falls back, never throws. */
function readEntry(raw: Record<string, unknown>): HarvestEntry {
  const quantity = str(raw.quantity).trim() ? Number(raw.quantity) : raw.quantity;
  return {
    id: str(raw.id),
    date: str(raw.date),
    quantity: typeof quantity === 'number' && Number.isFinite(quantity) ? quantity : 0,
    unit: raw.unit === undefined ? 'kg' : str(raw.unit),
    quality: str(raw.quality),
    notes: str(raw.notes),
    journalNoteId: str(raw.journal_note_id) || null,
  };
}

/** The entries of these plants or beds, newest first; equal dates: the later added first. */
export function entriesOf(
  harvestLogs: Record<string, unknown>,
  targetIds: Iterable<string>,
): { targetId: string; entry: HarvestEntry }[] {
  const rows: { targetId: string; entry: HarvestEntry }[] = [];
  for (const targetId of new Set(targetIds)) {
    const history = harvestLogs[targetId];
    if (!isDict(history) || !Array.isArray(history.records)) continue;
    for (const raw of history.records) {
      if (isDict(raw)) rows.push({ targetId, entry: readEntry(raw) });
    }
  }
  return rows.reverse().sort((a, b) => compare(b.entry.date, a.entry.date));
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// -- where an entry belongs --------------------------------------------------------

interface Species {
  speciesKey: string;
  speciesName: string;
}

/** What the plan itself says about a plant or bed; empty where it says nothing. */
export function storedSpecies(plan: PlanModel, targetId: string): Species {
  const plant = plan.plantById.get(targetId);
  const name = (plant ?? plan.bedById.get(targetId))?.name ?? '';
  return {
    speciesKey: plant && plant.speciesKey !== '_unknown' ? plant.speciesKey : '',
    speciesName: plant?.commonName || plant?.scientificName || name,
  };
}

/** Desktop: ui/operations/records.harvest_species_for_target. Written into the plan. */
export function desktopSpeciesFor(plan: PlanModel, targetId: string, lang: Lang): Species {
  const { speciesKey, speciesName } = storedSpecies(plan, targetId);
  const target = plan.plantById.get(targetId) ?? plan.bedById.get(targetId);
  return { speciesKey, speciesName: speciesName || typeLabel(target?.objectType ?? '', lang) };
}

// -- writing ---------------------------------------------------------------------

/** The text must not be written to. Nothing is repaired: the file stays as it is. */
export class PlanWriteError extends PlanFormatError {
  constructor(readonly code: 'not-json' | 'not-a-plan' | 'newer-version' | 'bad-harvest-data') {
    super(code);
  }
}

/** Entry field (same name in the file) → its node; the desktop omits an empty text. */
const FIELDS = {
  date: (entry: HarvestEntry) => entry.date,
  quantity: (entry: HarvestEntry) => pyFloat(entry.quantity),
  unit: (entry: HarvestEntry) => entry.unit,
  quality: (entry: HarvestEntry) => entry.quality || undefined,
  notes: (entry: HarvestEntry) => entry.notes || undefined,
};
const FIELD_NAMES = Object.keys(FIELDS) as (keyof typeof FIELDS)[];

/**
 * The note link does not count: the desktop cuts it when a new season starts, which is
 * no change a gardener could decide about.
 */
export const sameEntry = (a: HarvestEntry, b: HarvestEntry): boolean =>
  FIELD_NAMES.every((name) => a[name] === b[name]);

function childObject(parent: JObject, key: string): JObject | undefined {
  const node = parent.get(key);
  if (node === undefined || node instanceof Map) return node;
  throw new PlanWriteError('bad-harvest-data');
}

function ensureObject(parent: JObject, key: string, create = (): JObject => new Map()): JObject {
  const node = childObject(parent, key) ?? create();
  parent.set(key, node);
  return node;
}

function recordsOf(history: JObject): JNode[] {
  const records = history.get('records') ?? [];
  if (Array.isArray(records)) return records;
  throw new PlanWriteError('bad-harvest-data');
}

function readRoot(text: string): JObject {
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
  childObject(root, 'garden_journal_notes');
  return root;
}

function findRecord(root: JObject, targetId: string, id: string): JObject | undefined {
  const logs = childObject(root, 'harvest_logs');
  const history = logs && childObject(logs, targetId);
  return (history ? recordsOf(history) : []).find(
    (record): record is JObject => record instanceof Map && record.get('id') === id,
  );
}

function addRecord(
  root: JObject,
  { targetId, entry, noteText }: { targetId: string; entry: HarvestEntry; noteText: string },
  species: Species,
): void {
  const logs = ensureObject(root, 'harvest_logs');
  const history = ensureObject(logs, targetId, () => jObject({ target_id: targetId, records: [] }));
  const noteId = entry.journalNoteId || undefined;
  const record = jObject({
    id: entry.id,
    date: FIELDS.date(entry),
    quantity: FIELDS.quantity(entry),
    unit: FIELDS.unit(entry),
    quality: FIELDS.quality(entry),
    notes: FIELDS.notes(entry),
    journal_note_id: noteId,
  });
  history.set('records', [...recordsOf(history), record]);
  if (species.speciesKey) history.set('species_key', species.speciesKey);
  if (species.speciesName) history.set('species_name', species.speciesName);
  if (!noteId) return;
  ensureObject(root, 'garden_journal_notes').set(
    noteId,
    jObject({
      id: noteId,
      date: entry.date,
      text: noteText,
      scene_x: pyFloat(0),
      scene_y: pyFloat(0),
      tags: ['harvest'],
    }),
  );
}

function editRecord(root: JObject, record: JObject, entry: HarvestEntry, noteText: string): void {
  const before = readEntry(toValue(record) as Record<string, unknown>);
  for (const name of FIELD_NAMES) {
    if (before[name] === entry[name]) continue;
    const node = FIELDS[name](entry);
    if (node === undefined) record.delete(name);
    else record.set(name, node);
  }
  const notes = childObject(root, 'garden_journal_notes');
  const note = before.journalNoteId ? notes?.get(before.journalNoteId) : undefined;
  if (note instanceof Map) note.set('date', entry.date).set('text', noteText);
}

function deleteRecord(root: JObject, targetId: string, record: JObject): void {
  const logs = ensureObject(root, 'harvest_logs');
  const history = ensureObject(logs, targetId);
  const rest = recordsOf(history).filter((other) => other !== record);
  if (rest.length) history.set('records', rest);
  else logs.delete(targetId);
  if (!logs.size) root.delete('harvest_logs');

  const notes = childObject(root, 'garden_journal_notes');
  if (notes?.delete(str(record.get('journal_note_id'))) && !notes.size) {
    root.delete('garden_journal_notes');
  }
}

export const recordId = (op: HarvestOp): string => (op.type === 'delete' ? op.base.id : op.entry.id);

/** Does the file already say what this change wants? */
function isDone(op: HarvestOp, current: HarvestEntry | null): boolean {
  if (op.type === 'delete') return current === null;
  return current !== null && (op.type === 'add' || sameEntry(current, op.entry));
}

/**
 * Repeats the app's changes on the newest text of the plan (desktop: Add-, Edit- and
 * DeleteHarvestRecordCommand). Everything else in the file keeps its text, also
 * `metadata.modified`: it names the desktop's last save (see `desktopSave`). When no
 * change was applied, `text` is the input itself. Throws `PlanWriteError` for a text the
 * app must not write to; without changes there is nothing to refuse, so a plan of a newer
 * desktop can still be shown.
 */
export function applyOps(text: string, ops: HarvestOp[]): { text: string; results: OpResult[] } {
  if (!ops.length) return { text, results: [] };
  const root = readRoot(text);

  const apply = (op: HarvestOp, index: number): OpResult => {
    const { opId, targetId } = op;
    const id = recordId(op);
    const record = findRecord(root, targetId, id);
    const current = record ? readEntry(toValue(record) as Record<string, unknown>) : null;

    // Later changes to the same entry count, too: when the answer to an upload got lost,
    // the file already holds the end of the queue and its first step is no conflict.
    const done = ops
      .slice(index)
      .some((o) => o.targetId === targetId && recordId(o) === id && isDone(o, current));
    if (done) return { opId, outcome: 'already' };

    if (op.type === 'add') {
      addRecord(root, op, op);
      return { opId, outcome: 'applied' };
    }
    if (!record || !current || !sameEntry(current, op.base)) {
      return { opId, outcome: 'conflict', current };
    }
    if (op.type === 'delete') deleteRecord(root, targetId, record);
    else editRecord(root, record, op.entry, op.noteText);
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
 * name differ in harvest entries only. Null when the text does not say.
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
  const known = new Set([before, text].flatMap((version) => entryIds(readRoot(version))));
  let isChanged = false;
  for (const other of others.map(readRoot)) {
    const notes = childObject(other, 'garden_journal_notes');
    for (const [targetId, history] of childObject(other, 'harvest_logs') ?? []) {
      if (!(history instanceof Map)) continue;
      for (const record of recordsOf(history)) {
        const id = record instanceof Map ? record.get('id') : null;
        if (!(record instanceof Map) || typeof id !== 'string' || known.has(id)) continue;
        known.add(id);
        isChanged = true;
        const own = ensureObject(ensureObject(root, 'harvest_logs'), targetId, () =>
          new Map(history).set('records', []),
        );
        own.set('records', [...recordsOf(own), record]);
        const noteId = str(record.get('journal_note_id'));
        const note = notes?.get(noteId);
        if (note) ensureObject(root, 'garden_journal_notes').set(noteId, note);
      }
    }
  }
  return isChanged ? stringifyLossless(root) : text;
}

const entryIds = (root: JObject): unknown[] =>
  [...(childObject(root, 'harvest_logs')?.values() ?? [])].flatMap((history) =>
    history instanceof Map
      ? recordsOf(history).map((record) => (record instanceof Map ? record.get('id') : null))
      : [],
  );
