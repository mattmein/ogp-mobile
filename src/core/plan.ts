/** Turns the text of an `.ogp` file into the model the app shows. Read only. */
import type {
  Bed,
  IsoDate,
  Plant,
  PlanModel,
  RawObject,
  SpeciesCalendar,
  SuccessionEntry,
} from './types';
import { bearsOnWood } from './areas';
import { plantLabel } from './names';
import { readPeriods } from './seasons';

/** The newest format this app may WRITE (desktop: MAX_SUPPORTED_FILE_VERSION). */
export const MAX_VERSION: readonly [number, number] = [1, 5];

const PLANT_TYPES = new Set(['TREE', 'SHRUB', 'PERENNIAL']);
/** Desktop: PLANT_PARENT_TYPES. */
const BED_TYPES = new Set([
  'GARDEN_BED',
  'RAISED_BED',
  'CONTAINER',
  'CONTAINER_ROUND',
  'WALL_PLANTER',
  'TRELLIS',
  'POND_POOL',
]);

export class PlanFormatError extends Error {}

type Dict = Record<string, unknown>;

export function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const dict = (value: unknown): Dict => (isDict(value) ? value : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export function isNewerVersion(version: string): boolean {
  const match = /^(\d+)\.(\d+)/.exec(version);
  if (!match) return false; // like the desktop: unreadable means old
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > MAX_VERSION[0] || (major === MAX_VERSION[0] && minor > MAX_VERSION[1]);
}

/** Desktop: models/plant_data.species_key. */
export function speciesKey(species: Dict): string {
  for (const key of ['source_id', 'scientific_name', 'common_name']) {
    const value = text(species[key]).trim();
    if (value) return value.toLowerCase();
  }
  return '_unknown';
}

/** Desktop: core/plan_timeline.instance_date — a strict ISO day or nothing. */
export function strictIsoDate(value: unknown): IsoDate | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

function readCalendar(species: Dict): SpeciesCalendar | null {
  // The desktop drops a record without both names or with an unknown anchor.
  if (typeof species.scientific_name !== 'string' || typeof species.common_name !== 'string') {
    return null;
  }
  const anchor = 'anchor' in species ? species.anchor : 'last_frost';
  if (anchor !== 'last_frost' && anchor !== 'first_frost') return null;
  return {
    anchor,
    indoor_sow_start: num(species.indoor_sow_start),
    indoor_sow_end: num(species.indoor_sow_end),
    direct_sow_start: num(species.direct_sow_start),
    direct_sow_end: num(species.direct_sow_end),
    transplant_start: num(species.transplant_start),
    transplant_end: num(species.transplant_end),
    harvest_start: num(species.harvest_start),
    harvest_end: num(species.harvest_end),
    prick_out_after_days: num(species.prick_out_after_days),
    harden_off_days: num(species.harden_off_days),
  };
}

function flatten(objects: RawObject[], out: RawObject[] = []): RawObject[] {
  for (const object of objects) {
    out.push(object);
    if (Array.isArray(object.children)) flatten(object.children.filter(isDict), out);
  }
  return out;
}

const layersWhere = (layers: unknown, is: (layer: Record<string, unknown>) => boolean): Set<string> =>
  new Set((Array.isArray(layers) ? layers : []).filter(isDict).filter(is).map((layer) => text(layer.id)));

export function parsePlan(source: string): PlanModel {
  let data: unknown;
  try {
    data = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new PlanFormatError('not-json');
  }
  if (!isDict(data) || !Array.isArray(data.objects)) throw new PlanFormatError('not-a-plan');

  const objects = data.objects.filter(isDict) as RawObject[];
  const flat = flatten(objects);

  // Either side of the bed/plant link is enough (desktop: _relink_parent_child_relationships).
  const parentOf = new Map<string, string>();
  for (const object of flat) {
    if (typeof object.parent_bed_id === 'string' && object.item_id) {
      parentOf.set(object.item_id, object.parent_bed_id);
    }
  }
  for (const object of flat) {
    if (!object.item_id || !Array.isArray(object.child_item_ids)) continue;
    for (const child of object.child_item_ids) {
      if (typeof child === 'string') parentOf.set(child, object.item_id);
    }
  }

  const beds: Bed[] = [];
  const bedById = new Map<string, Bed>();
  const plants: Plant[] = [];
  const plantById = new Map<string, Plant>();
  for (const object of flat) {
    const id = object.item_id;
    const objectType = text(object.object_type);
    if (!id || bedById.has(id) || !BED_TYPES.has(objectType)) continue;
    const bed: Bed = { id, objectType, name: text(object.name), plantIds: [] };
    beds.push(bed);
    bedById.set(id, bed);
  }
  for (const object of flat) {
    const id = object.item_id;
    const objectType = text(object.object_type);
    const metadata = dict(object.metadata);
    const species = isDict(metadata.plant_species) ? metadata.plant_species : null;
    if (!id || plantById.has(id) || !(PLANT_TYPES.has(objectType) || species)) continue;
    const instance = dict(metadata.plant_instance);
    const parent = parentOf.get(id);
    const bed = parent ? bedById.get(parent) : undefined;
    // Desktop: effective_periods. The plant counts before its species.
    const periods = (key: string) => readPeriods(instance[key]) ?? readPeriods(species?.[key]);
    const harvest = periods('harvest_periods');
    const hasHarvest = harvest !== null && harvest.length > 0;
    const plant: Plant = {
      id,
      objectType,
      name: text(object.name),
      number: null,
      speciesKey: species ? speciesKey(species) : '_unknown',
      commonName: text(species?.common_name) || text(object.plant_species),
      scientificName: text(species?.scientific_name),
      variety: text(instance.variety_cultivar).trim(),
      bedId: bed?.id ?? null,
      inOrchard: !bed && bearsOnWood(objectType, species ?? {}, hasHarvest),
      edible: species?.edible === true || hasHarvest,
      calendar: species ? readCalendar(species) : null,
      bloom: periods('bloom_periods'),
      harvest,
      planted: strictIsoDate(instance.planting_date),
      removed: strictIsoDate(instance.removal_date),
    };
    plants.push(plant);
    plantById.set(id, plant);
    bed?.plantIds.push(id);
  }

  // Trees are harvested one by one, so two apple trees must be told apart.
  // The German label, because it is the only one that differs from the names in the file.
  const byLabel = new Map<string, { plant: Plant; x: number }[]>();
  for (const object of flat) {
    const plant = plantById.get(object.item_id ?? '');
    if (plant?.objectType !== 'TREE') continue;
    const label = plantLabel(plant, 'de').toLowerCase();
    const x = num(object.center_x) ?? num(object.x) ?? 0;
    byLabel.set(label, [...(byLabel.get(label) ?? []), { plant, x }]);
  }
  for (const trees of byLabel.values()) {
    if (trees.length < 2) continue;
    trees.sort((a, b) => a.x - b.x || (a.plant.id < b.plant.id ? -1 : 1));
    trees.forEach(({ plant }, i) => (plant.number = i + 1));
  }

  const succession: SuccessionEntry[] = [];
  for (const [bedId, raw] of Object.entries(dict(data.succession_plans))) {
    const entries = dict(raw).entries;
    if (!Array.isArray(entries)) continue;
    for (const entry of entries.filter(isDict)) {
      succession.push({
        id: text(entry.id),
        bedId,
        speciesKey: text(entry.species_key),
        commonName: text(entry.common_name),
        start: text(entry.start_date),
        end: text(entry.end_date),
      });
    }
  }

  const canvas = dict(data.canvas);
  const location = dict(data.location);
  const frost = dict(location.frost_dates);
  const version = String(data.version ?? '1.0');
  return {
    version,
    readOnly: isNewerVersion(version),
    canvas: { width: num(canvas.width) ?? 5000, height: num(canvas.height) ?? 3000 },
    lastFrost: text(frost.last_spring_frost) || null,
    firstFrost: text(frost.first_fall_frost) || null,
    latitude: num(location.latitude),
    longitude: num(location.longitude),
    northAngle: num(data.north_angle_deg) ?? 0,
    objects,
    hiddenLayers: layersWhere(data.layers, (layer) => layer.visible === false),
    lockedLayers: layersWhere(data.layers, (layer) => layer.locked === true),
    plants,
    beds,
    plantById,
    bedById,
    succession,
    propagationOverrides: dict(data.propagation_overrides) as PlanModel['propagationOverrides'],
    harvestLogs: dict(data.harvest_logs),
    pestLogs: dict(data.pest_disease_logs),
    journalNotes: dict(data.garden_journal_notes),
    manualTasks: dict(data.manual_tasks),
    taskStates: dict(data.task_states),
    taskCompletions: (Array.isArray(data.task_completions) ? data.task_completions : []).filter(
      (id) => typeof id === 'string',
    ),
  };
}

export interface Place {
  latitude: number;
  longitude: number;
  /** Where north is on the plan, in degrees clockwise from its top. */
  north: number;
}

/** Null for a plan without a place on earth: nobody knows where its sun stands. */
export function placeOf({ latitude, longitude, northAngle }: PlanModel): Place | null {
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude, north: northAngle };
}

/** The objects as they are in the file, by id, members of groups included. */
export function rawsOf(plan: PlanModel): Map<string, RawObject> {
  const all = new Map<string, RawObject>();
  const walk = (raw: RawObject) => {
    if (raw.item_id && !all.has(raw.item_id)) all.set(raw.item_id, raw);
    raw.children?.forEach(walk);
  };
  plan.objects.forEach(walk);
  return all;
}

/** Desktop: core/plan_timeline.plant_present. */
export function plantPresent(plant: Plant, day: IsoDate): boolean {
  return (!plant.planted || day >= plant.planted) && (!plant.removed || day < plant.removed);
}
