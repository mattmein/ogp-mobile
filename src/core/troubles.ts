/** Pests and diseases of a plant or bed (desktop: models/pest_log). */
import { jObject } from './lossless';
import {
  adoptRecords,
  appendRecord,
  asRecord,
  type Book,
  changeFields,
  ensureObject,
  type Fields,
  findRecord,
  readRecords,
  recordIds,
  recordsOf,
  str,
} from './records';
import type { TroubleEntry, TroubleOp } from './types';

const LOGS = 'pest_disease_logs';
export const SEVERITIES = ['low', 'medium', 'high'] as const;

/** Desktop: PestLogRecord.from_dict. */
function read(raw: Record<string, unknown>): TroubleEntry {
  return {
    id: str(raw.id),
    date: str(raw.date),
    what: raw.entry_type === 'disease' ? 'disease' : 'pest',
    name: str(raw.name),
    severity: str(raw.severity) || 'low',
    treatment: str(raw.treatment),
    notes: str(raw.notes),
    resolved: raw.resolved === true,
    photo: str(raw.photo_path) || null,
  };
}

/** In the order in which the desktop writes them. */
const fields = (entry: TroubleEntry): Fields => ({
  date: entry.date,
  entry_type: entry.what,
  name: entry.name,
  severity: entry.severity,
  resolved: entry.resolved,
  treatment: entry.treatment || undefined,
  notes: entry.notes || undefined,
  photo_path: entry.photo ?? undefined,
});

/** Newest first. */
export const troublesOf = (pestLogs: Record<string, unknown>, targetIds: Iterable<string>) =>
  readRecords(pestLogs, targetIds, read);

/** Desktop: AddPestLogCommand, EditPestLogCommand, DeletePestLogCommand. */
export const troubleBook: Book<TroubleOp> = {
  read,
  fields,
  find: (root, targetId, id) => findRecord(root, LOGS, targetId, id),
  add(root, { targetId, entry }) {
    appendRecord(root, LOGS, targetId, jObject({ id: entry.id, ...fields(entry) }));
  },
  edit(_, record, { entry }) {
    changeFields(record, fields(read(asRecord(record))), fields(entry));
  },
  remove(root, targetId, record) {
    const history = ensureObject(ensureObject(root, LOGS), targetId);
    // An empty history stays where it was, as at the desktop.
    history.set('records', recordsOf(history).filter((other) => other !== record));
  },
  ids: (root) => recordIds(root, LOGS),
  adopt: (root, other, known) => adoptRecords(root, other, LOGS, known),
};
