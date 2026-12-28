/** Harvest entries (desktop: models/harvest_log): their words, reading and writing them. */
import { jObject, pyFloat } from './lossless';
import { typeLabel } from './names';
import {
  adoptRecords,
  appendRecord,
  asRecord,
  type Book,
  changeFields,
  childObject,
  ensureObject,
  type Fields,
  findRecord,
  readRecords,
  recordIds,
  recordsOf,
  str,
} from './records';
import type { HarvestEntry, HarvestOp, Lang, PlanModel } from './types';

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
export const entriesOf = (harvestLogs: Record<string, unknown>, targetIds: Iterable<string>) =>
  readRecords(harvestLogs, targetIds, readEntry);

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

const LOGS = 'harvest_logs';
const NOTES = 'garden_journal_notes';

/**
 * The note link does not count: the desktop cuts it when a new season starts, which is
 * no change a gardener could decide about.
 */
const fields = (entry: HarvestEntry): Fields => ({
  date: entry.date,
  quantity: pyFloat(entry.quantity),
  unit: entry.unit,
  quality: entry.quality || undefined,
  notes: entry.notes || undefined,
});

/** Desktop: AddHarvestRecordCommand, EditHarvestRecordCommand, DeleteHarvestRecordCommand. */
export const harvestBook: Book<HarvestOp> = {
  read: readEntry,
  fields,
  find: (root, targetId, id) => findRecord(root, LOGS, targetId, id),
  add(root, { targetId, entry, noteText, speciesKey, speciesName }) {
    const noteId = entry.journalNoteId || undefined;
    const record = jObject({ id: entry.id, ...fields(entry), journal_note_id: noteId });
    const history = appendRecord(root, LOGS, targetId, record);
    if (speciesKey) history.set('species_key', speciesKey);
    if (speciesName) history.set('species_name', speciesName);
    if (!noteId) return;
    ensureObject(root, NOTES).set(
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
  },
  edit(root, record, { entry, noteText }) {
    const before = readEntry(asRecord(record));
    changeFields(record, fields(before), fields(entry));
    const note = before.journalNoteId ? childObject(root, NOTES)?.get(before.journalNoteId) : undefined;
    if (note instanceof Map) note.set('date', entry.date).set('text', noteText);
  },
  remove(root, targetId, record) {
    const logs = ensureObject(root, LOGS);
    const history = ensureObject(logs, targetId);
    const rest = recordsOf(history).filter((other) => other !== record);
    if (rest.length) history.set('records', rest);
    else logs.delete(targetId);
    if (!logs.size) root.delete(LOGS);

    const notes = childObject(root, NOTES);
    if (notes?.delete(str(record.get('journal_note_id'))) && !notes.size) root.delete(NOTES);
  },
  ids: (root) => recordIds(root, LOGS),
  adopt(root, other, known) {
    const notes = childObject(other, NOTES);
    adoptRecords(root, other, LOGS, known, (record) => {
      const noteId = str(record.get('journal_note_id'));
      const note = notes?.get(noteId);
      if (note) ensureObject(root, NOTES).set(noteId, note);
    });
  },
};
