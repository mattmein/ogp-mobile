/** Names a reader sees. Never write one of these into a plan. */
import names from '../data/names.json';
import type { Bed, Lang, Plant, PlanModel } from './types';

const plantNames = names.plants as Record<string, string[] | undefined>;
const typeNames = names.types as Record<string, string[] | undefined>;

/**
 * The species in the UI language. The desktop's library stores English names; they are
 * translated only while the plan still carries the library's own name, so a name the
 * gardener typed always stays.
 */
export function speciesLabel(
  species: Pick<Plant, 'commonName' | 'scientificName'>,
  lang: Lang,
): string {
  const { commonName, scientificName } = species;
  const known = plantNames[scientificName.toLowerCase()];
  if (lang === 'de' && known?.[1] && known[0]?.toLowerCase() === commonName.toLowerCase()) {
    return known[1];
  }
  return commonName || scientificName;
}

export function typeLabel(objectType: string, lang: Lang): string {
  return typeNames[objectType]?.[lang === 'de' ? 1 : 0] ?? '';
}

export function plantLabel(plant: Plant, lang: Lang): string {
  const species = speciesLabel(plant, lang);
  const own = plant.name.trim();
  const isLibraryName = own.toLowerCase() === plant.commonName.toLowerCase();
  const name = (own && !isLibraryName ? own : species) || typeLabel(plant.objectType, lang);
  return plant.number ? `${name} ${plant.number}` : name;
}

export function bedLabel(bed: Bed, lang: Lang): string {
  const own = bed.name.trim();
  const english = typeLabel(bed.objectType, 'en');
  return own && own !== english ? own : typeLabel(bed.objectType, lang);
}

/** "Tomate, Hochbeet 1"; empty for something that is not in the plan. */
export function targetLabel(plan: PlanModel, targetId: string, lang: Lang): string {
  const plant = plan.plantById.get(targetId);
  const bed = plan.bedById.get(plant?.bedId ?? targetId);
  return [plant && plantLabel(plant, lang), bed && bedLabel(bed, lang)].filter(Boolean).join(', ');
}
