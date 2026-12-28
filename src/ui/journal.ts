/** What the journal shows, computed without any UI. */
import { type Area, membersOf } from '../core/areas';
import { boundsOf, drawables, hitTest, middleOf, type Point } from '../core/geometry';
import { targetLabel } from '../core/names';
import { notesOf, type PlacedNote } from '../core/notes';
import { troublesOf } from '../core/troubles';
import type { Lang, PlanModel, TroubleEntry } from '../core/types';

export interface TroubleRow {
  targetId: string;
  entry: TroubleEntry;
  /** Empty when the plant or bed is not in the plan any more. */
  place: string;
}

/** Of a plant, of an area, or of the whole garden; newest first. */
export function troubleRows(plan: PlanModel, lang: Lang, id: string | null): TroubleRow[] {
  const targets = id ? membersOf(plan, id) : Object.keys(plan.pestLogs);
  return troublesOf(plan.pestLogs, targets).map(({ targetId, entry }) => ({
    targetId,
    entry,
    place: targetLabel(plan, targetId, lang),
  }));
}

export interface NoteRow {
  note: PlacedNote;
  /** What the pin stands on or right beside; may be empty. */
  place: string;
}

/** A pin names what is under it, or nearly so: nobody aims better than that at a phone. */
const NEAR = 30; // cm

const thingAt = (shapes: ReturnType<typeof drawables>, { x, y }: Point): string | null =>
  hitTest(shapes, x, y, 0) ?? hitTest(shapes, x, y, NEAR);

/** Steps from the middle of a thing to its edge in which a free place is looked for. */
const STEPS = 12;

/** Where the pin of a note about a plant or bed goes: as near its middle as nothing else is hit. */
export function placeOn(plan: PlanModel, id: string): Point | null {
  const shapes = drawables(plan);
  const box = boundsOf(shapes.filter((shape) => shape.id === id));
  if (!box) return null;
  const middle = middleOf(box);
  const step = { x: (box.maxX - middle.x) / STEPS, y: (box.maxY - middle.y) / STEPS };
  const places: Point[] = [];
  for (let i = -STEPS; i <= STEPS; i++) {
    for (let j = -STEPS; j <= STEPS; j++) places.push({ x: middle.x + i * step.x, y: middle.y + j * step.y });
  }
  const away = (p: Point) => Math.hypot(p.x - middle.x, p.y - middle.y);
  places.sort((a, b) => away(a) - away(b));
  return places.find((p) => thingAt(shapes, p) === id) ?? middle;
}

export function noteRows(plan: PlanModel, lang: Lang, area: Area): NoteRow[] {
  const shapes = drawables(plan);
  const members = area && new Set(membersOf(plan, area));
  return notesOf(plan).flatMap((note) => {
    const id = note.pinId ? thingAt(shapes, note) : null;
    if (members && !(id && members.has(id))) return [];
    return [{ note, place: id ? targetLabel(plan, id, lang) : '' }];
  });
}
