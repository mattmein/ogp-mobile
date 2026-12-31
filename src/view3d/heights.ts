/** How tall a thing is and where it stands, in centimetres. Desktop: core/object_height.py. */
import { isDict } from '../core/plan';
import type { IsoDate, RawObject } from '../core/types';
import { estimates, estimatesByType, heights } from './looks';

const CONTAINERS = new Set(['CONTAINER', 'CONTAINER_ROUND', 'WALL_PLANTER']);
const PLANTS = new Set(['TREE', 'SHRUB', 'PERENNIAL']);
const DEFAULT_FILL = 30;
/** The soil of a bed lies this far below its rim. */
const SOIL_DROP = 2;

type Dict = Record<string, unknown>;
const dict = (value: unknown): Dict => (isDict(value) ? value : {});
const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

function yearsToMaturity(species: Dict, objectType: string): number {
  const days = [positive(species.days_to_maturity_min), positive(species.days_to_maturity_max)];
  const known = days.filter((n) => n !== null);
  if (objectType === 'TREE') return 10;
  if (known.length) return Math.max(known.reduce((a, b) => a + b) / known.length / 365, 1 / 365);
  const cycle = typeof species.cycle === 'string' ? species.cycle.toLowerCase() : '';
  return cycle.includes('annual') && !cycle.includes('perennial') ? 150 / 365 : 3;
}

/** Its height and spread as measured, and at most. */
const sizesOf = (species: Dict | null, instance: Dict) => ({
  height: { now: positive(instance.current_height_cm), most: positive(species?.max_height_cm) },
  spread: {
    now: positive(instance.current_spread_cm) ?? positive(instance.current_diameter_cm),
    most: positive(species?.max_spread_cm),
  },
});

/** What was measured, or what the other measure implies, grown since it was planted; null without any. */
function grown(raw: RawObject, day: IsoDate, what: 'height' | 'spread'): number | null {
  const metadata = dict(raw.metadata);
  const species = isDict(metadata.plant_species) ? metadata.plant_species : null;
  const instance = dict(metadata.plant_instance);
  const sizes = sizesOf(species, instance);
  const [{ now, most }, other] = [sizes[what], sizes[what === 'height' ? 'spread' : 'height']];
  const current = now ?? (most && other.now && other.most ? most * Math.min(1, other.now / other.most) : null);
  if (!current || !species || !most || current >= most) return current;
  const planted = typeof instance.planting_date === 'string' ? instance.planting_date.slice(0, 10) : '';
  const age = (Date.parse(day) - Date.parse(planted)) / 86_400_000 / 365;
  if (Number.isNaN(age)) return current;
  return current + (most - current) * Math.min(1, Math.max(0, age / yearsToMaturity(species, raw.object_type ?? '')));
}

/** Null when the desktop knows no height either. */
export function heightOf(raw: RawObject, day: IsoDate): number | null {
  const metadata = dict(raw.metadata);
  const type = raw.object_type ?? '';
  const explicit = positive(metadata.object_height_cm);
  if (explicit) return explicit;
  if (CONTAINERS.has(type)) return positive(metadata.container_height_cm) ?? DEFAULT_FILL;
  if (!PLANTS.has(type)) return heights[type] ?? null;

  return grown(raw, day, 'height') ?? positive(dict(metadata.plant_species).max_height_cm);
}

/** The radius of a plant that has been measured; null: as wide as it is drawn. */
export function canopyOf(raw: RawObject, day: IsoDate): number | null {
  const spread = grown(raw, day, 'spread');
  return spread && spread / 2;
}

/** A plant always gets a height: the desktop's estimate where the plan has none. */
export function plantHeight(raw: RawObject, day: IsoDate): number {
  const category = typeof raw.plant_category === 'string' ? raw.plant_category : '';
  return (
    heightOf(raw, day) ?? estimates[category] ?? estimatesByType[raw.object_type ?? ''] ?? 60
  );
}

/** How high the soil (or the water) of a bed lies above the ground. */
export function surfaceOf(bed: RawObject | undefined, day: IsoDate): number {
  if (!bed) return 0;
  const type = bed.object_type ?? '';
  const height = heightOf(bed, day);
  if (type === 'POND_POOL') return height ? Math.max(0.5, height - Math.min(6, height / 4)) : 1;
  if (type === 'TRELLIS' || !height) return 0;
  return CONTAINERS.has(type) ? height : Math.max(height - SOIL_DROP, 0);
}
