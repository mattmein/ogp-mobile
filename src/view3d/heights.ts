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

/** The measured height, or the one its measured spread implies. */
function currentHeight(species: Dict | null, instance: Dict): number | null {
  const measured = positive(instance.current_height_cm);
  if (measured || !species) return measured;
  const spread = positive(instance.current_spread_cm) ?? positive(instance.current_diameter_cm);
  const [maxSpread, maxHeight] = [positive(species.max_spread_cm), positive(species.max_height_cm)];
  if (!spread || !maxSpread || !maxHeight) return null;
  return maxHeight * Math.min(1, spread / maxSpread);
}

/** Null when the desktop knows no height either. */
export function heightOf(raw: RawObject, day: IsoDate): number | null {
  const metadata = dict(raw.metadata);
  const type = raw.object_type ?? '';
  const explicit = positive(metadata.object_height_cm);
  if (explicit) return explicit;
  if (CONTAINERS.has(type)) return positive(metadata.container_height_cm) ?? DEFAULT_FILL;
  if (!PLANTS.has(type)) return heights[type] ?? null;

  const species = isDict(metadata.plant_species) ? metadata.plant_species : null;
  const instance = dict(metadata.plant_instance);
  const current = currentHeight(species, instance);
  const mature = positive(species?.max_height_cm);
  if (!current) return mature;
  const planted = typeof instance.planting_date === 'string' ? instance.planting_date.slice(0, 10) : '';
  const age = (Date.parse(day) - Date.parse(planted)) / 86_400_000 / 365;
  if (!species || !mature || Number.isNaN(age) || current >= mature) return current;
  return current + (mature - current) * Math.min(1, Math.max(0, age / yearsToMaturity(species, type)));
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
