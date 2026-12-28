/**
 * What can be looked at alone: a bed, by its id, or the orchard, which is every fruit or nut
 * tree and shrub that stands in no bed. Null is the whole garden.
 */
import type { Plant, PlanModel } from './types';

export type Area = string | null;
/** Not an id of the plan: those are UUIDs. */
export const ORCHARD = 'orchard';

export const isIn = (area: Area, plant: Plant | undefined): boolean =>
  !area || (area === ORCHARD ? !!plant?.inOrchard : plant?.bedId === area);

/** The ids of everything in it, a bed itself included. */
export const membersOf = (plan: PlanModel, area: string): string[] =>
  area === ORCHARD
    ? plan.plants.filter((plant) => plant.inOrchard).map(({ id }) => id)
    : [area, ...(plan.bedById.get(area)?.plantIds ?? [])];

const WOODY = new Set(['canopy', 'sub_canopy', 'shrub', 'vine']);
const FRUIT = new Set(['fruit', 'seeds', 'nuts']);

/** Whether a plant with this record bears fruit or nuts on wood. */
export function bearsOnWood(
  objectType: string,
  species: Record<string, unknown>,
  hasHarvest: boolean,
): boolean {
  const { permaculture_layer: layer, cycle, edible, edible_parts: parts } = species;
  // The desktop draws tomatoes and flax as shrubs, too; without a record a shrub is one.
  const isShrub = typeof layer === 'string' ? WOODY.has(layer) : objectType === 'SHRUB';
  const isWoody = objectType === 'TREE' || (isShrub && cycle !== 'annual' && cycle !== 'biennial');
  const isFruit = !Array.isArray(parts) || !parts.length || parts.some((part) => FRUIT.has(part));
  return isWoody && (hasHarvest || (edible === true && isFruit));
}
