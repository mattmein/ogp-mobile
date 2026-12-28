/** The garden journal: notes with a pin in the plan (desktop: models/journal_note, journal_pin_item). */
import { jObject, pyFloat, type JNode, type JObject } from './lossless';
import { isDict } from './plan';
import {
  asRecord,
  type Book,
  changeFields,
  childObject,
  compare,
  ensureObject,
  type Fields,
  str,
} from './records';
import type { NoteEntry, NoteOp, PlanModel, RawObject } from './types';

const NOTES = 'garden_journal_notes';
const PIN = 'journal_pin';

const finite = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

function read(raw: Record<string, unknown>): NoteEntry {
  return {
    id: str(raw.id),
    date: str(raw.date),
    text: str(raw.text),
    photo: str(raw.photo_path) || null,
    x: finite(raw.scene_x),
    y: finite(raw.scene_y),
    pinId: null,
  };
}

/** Not the place: somebody who moves the pin at the desktop does not change the note. */
const fields = (entry: NoteEntry): Fields => ({
  date: entry.date,
  text: entry.text,
  photo_path: entry.photo ?? undefined,
});

export interface PlacedNote extends NoteEntry {
  /** Its pin is part of a group or on a locked layer: the desktop does not delete it then. */
  isFixed: boolean;
  /** Its layer is switched off. */
  isHidden: boolean;
}

/**
 * The gardener's own notes, newest first. Those that the harvest log writes are left out:
 * they repeat what the harvest list shows.
 */
export function notesOf(plan: PlanModel): PlacedNote[] {
  const pins = new Map<string, { raw: RawObject; group: RawObject | null }>();
  const walk = (raw: RawObject, group: RawObject | null) => {
    if (raw.type === PIN) pins.set(str(raw.note_id), { raw, group });
    raw.children?.filter(isDict).forEach((child) => walk(child as RawObject, group ?? raw));
  };
  plan.objects.forEach((raw) => walk(raw, null));
  return Object.values(plan.journalNotes)
    .filter(isDict)
    .filter((raw) => str(raw.id) && !(Array.isArray(raw.tags) && raw.tags.includes('harvest')))
    .map((raw) => {
      const note = read(raw);
      const pin = pins.get(note.id);
      const layer = str((pin?.group ?? pin?.raw)?.layer_id);
      return {
        ...note,
        pinId: str(pin?.raw.item_id) || null,
        isFixed: Boolean(pin?.group) || plan.lockedLayers.has(layer),
        isHidden: plan.hiddenLayers.has(layer),
      };
    })
    .reverse()
    .sort((a, b) => compare(b.date, a.date));
}

// -- writing ---------------------------------------------------------------------

const isPinOf = (node: JNode, noteId: string): node is JObject =>
  node instanceof Map && node.get('type') === PIN && node.get('note_id') === noteId;

const objectsOf = (root: JObject): JNode[] => root.get('objects') as JNode[]; // readRoot has looked

/** The desktop takes the layer somebody works on. Here: the lowest that can be seen and changed. */
function layerOf(root: JObject): JNode | undefined {
  const layers = root.get('layers');
  const all = (Array.isArray(layers) ? layers : []).filter((layer) => layer instanceof Map);
  const free = all.find((layer) => layer.get('visible') !== false && layer.get('locked') !== true);
  return (free ?? all[0])?.get('id');
}

/** Desktop: AddJournalNoteCommand, EditJournalNoteCommand, DeleteJournalNoteCommand. */
export const noteBook: Book<NoteOp> = {
  read,
  fields,
  find(root, _, id) {
    const notes = childObject(root, NOTES);
    return notes && childObject(notes, id);
  },
  add(root, { entry }) {
    const { id, date, text, photo, x, y, pinId } = entry;
    ensureObject(root, NOTES).set(
      id,
      jObject({ id, date, text, scene_x: pyFloat(x), scene_y: pyFloat(y), photo_path: photo ?? undefined }),
    );
    const objects = objectsOf(root);
    if (!pinId || objects.some((node) => isPinOf(node, id))) return;
    objects.push(
      jObject({ type: PIN, item_id: pinId, note_id: id, x: pyFloat(x), y: pyFloat(y), layer_id: layerOf(root) }),
    );
  },
  edit(_, record, { entry }) {
    changeFields(record, fields(read(asRecord(record))), fields(entry));
  },
  remove(root, id) {
    const notes = childObject(root, NOTES);
    notes?.delete(id);
    if (notes && !notes.size) root.delete(NOTES);
    root.set('objects', objectsOf(root).filter((node) => !isPinOf(node, id)));
  },
  ids: (root) => [...(childObject(root, NOTES)?.keys() ?? [])],
  adopt(root, other, known) {
    for (const [id, note] of childObject(other, NOTES) ?? []) {
      const pin = objectsOf(other).find((node) => isPinOf(node, id));
      // A note without a pin belongs to a harvest and comes with it.
      if (!pin || known.has(id)) continue;
      known.add(id);
      ensureObject(root, NOTES).set(id, note);
      objectsOf(root).push(pin);
    }
  },
};
