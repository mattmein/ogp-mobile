/** What the plan knows about one plant, ready to print. Only what somebody or the library has filled in. */
import { isDict, rawsOf, strictIsoDate } from '../core/plan';
import { formatQuantity } from '../core/harvest';
import type { IsoDate, Lang, PlanModel } from '../core/types';
import { formatDate, formatSince, type T, type TextKey, wordFor } from '../i18n';

export interface Fact {
  label: string;
  value: string;
}
export interface FactGroup {
  title: TextKey;
  facts: Fact[];
  /** The gardener's own words. */
  notes: string;
}

/** The desktop writes 0, "" and "unknown" where nothing is known. */
const text = (value: unknown): string => {
  const plain = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  return plain === 'unknown' ? '' : plain;
};
const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

export function plantFacts(plan: PlanModel, id: string, today: IsoDate, lang: Lang, t: T): FactGroup[] {
  const raw = rawsOf(plan).get(id);
  const metadata = raw?.metadata ?? {};
  const species = isDict(metadata.plant_species) ? metadata.plant_species : {};
  const own = isDict(metadata.plant_instance) ? metadata.plant_instance : {};

  const number = (value: number) => formatQuantity(value, lang);
  const range = (low: unknown, high: unknown, unit: (value: string, highest: number) => string): string => {
    const [from, to] = [positive(low), positive(high)];
    if (to === null) return from === null ? '' : unit(t('from', { value: number(from) }), from);
    return unit(from === null || from === to ? number(to) : `${number(from)}–${number(to)}`, to);
  };
  /** Centimetres as written in the plan, metres once they are the better word. */
  const size = (low: unknown, high: unknown): string => {
    const isTall = Math.max(positive(low) ?? 0, positive(high) ?? 0) >= 200;
    const scaled = (value: unknown) => (positive(value) ?? 0) / (isTall ? 100 : 1);
    return range(scaled(low), scaled(high), (value) => `${value} ${isTall ? 'm' : 'cm'}`);
  };
  const days = (low: unknown, high: unknown) => range(low, high, (value) => t('days', { n: value }));
  const word = (kind: string, value: unknown): string => {
    const token = text(value);
    return token && wordFor(kind, token, lang);
  };
  const words = (kind: string, values: unknown): string =>
    (Array.isArray(values) ? values : []).map((value) => word(kind, value)).filter(Boolean).join(', ');
  const day = (value: unknown, isAged = false): string => {
    const date = strictIsoDate(value);
    if (!date) return '';
    return formatDate(date, lang, true) + (isAged ? ` (${formatSince(date, today, lang)})` : '');
  };

  const nutrients = [
    word('nutrients', species.nutrient_demand),
    (['n', 'p', 'k'] as const)
      .flatMap((name) => {
        const level = word('level', species[`${name}_demand`]);
        return level ? [`${name.toUpperCase()}\u00a0${level.toLowerCase().replaceAll(' ', '\u00a0')}`] : [];
      })
      .join(', '),
  ].filter(Boolean);
  const zone = range(species.hardiness_zone_min, species.hardiness_zone_max, (value) => t('zone', { value }));
  // Desktop: core/plant_sizing. A distance set by hand counts before the width of the species.
  const spacing = positive(raw?.spacing_radius_cm);
  const temperature = species.min_germination_temp_c;
  const customFields = Object.entries(isDict(own.custom_fields) ? own.custom_fields : {});

  const group = (title: TextKey, facts: [TextKey, string][], more: Fact[] = [], notes = ''): FactGroup => ({
    title,
    facts: [...facts.map(([key, value]) => ({ label: t(key), value })), ...more].filter((fact) => fact.value),
    notes,
  });
  return [
    group(
      'thisPlant',
      [
        ['variety', text(own.variety_cultivar)],
        ['planted', day(own.planting_date, true)],
        ['removed', day(own.removal_date)],
        ['heightNow', size(null, own.current_height_cm)],
        ['widthNow', size(null, own.current_spread_cm ?? own.current_diameter_cm)],
        ['spacing', size(null, spacing && spacing * 2)],
      ],
      customFields.map(([label, value]) => ({ label, value: text(value) })),
      text(own.notes),
    ),
    group('care', [
      ['sun', word('sun', species.sun_requirement)],
      ['water', word('level', species.water_needs)],
      ['nutrients', nutrients.join(' · ')],
      ['soilPh', range(species.ph_min, species.ph_max, (value) => value)],
      ['soil', text(species.soil_type)],
      ['frost', [word('frost', species.frost_tolerance), zone].filter(Boolean).join(' · ')],
    ]),
    group('sowing', [
      ['seedDepth', size(null, species.seed_depth_cm)],
      ['germinationTemp', typeof temperature === 'number' ? `${t('from', { value: number(temperature) })} °C` : ''],
      ['germination', days(species.days_to_germination_min, species.days_to_germination_max)],
      ['maturity', days(species.days_to_maturity_min, species.days_to_maturity_max)],
    ]),
    group(
      'species',
      [
        ['botanical', text(species.scientific_name)],
        ['family', text(species.family)],
        ['cycle', word('cycle', species.cycle)],
        ['height', size(species.min_height_cm, species.max_height_cm)],
        ['width', size(species.min_spread_cm, species.max_spread_cm)],
        ['growth', word('growth', species.growth_rate)],
        ['pollination', [word('pollination', species.pollination_type), word('flower', species.flower_type)].filter(Boolean).join(' · ')],
        ['edibleParts', words('parts', species.edible_parts)],
        ['uses', words('uses', species.functions)],
      ],
      [],
      text(species.description),
    ),
  ].filter((found) => found.facts.length > 0 || found.notes);
}

export interface Trouble {
  id: string;
  title: string;
  about: string;
  isOver: boolean;
}

/** Pests and diseases noted for this plant on the desktop: what is still going on first. */
export function troublesOf(plan: PlanModel, id: string, lang: Lang, t: T): Trouble[] {
  const history = plan.pestLogs[id];
  const records = isDict(history) && Array.isArray(history.records) ? history.records.filter(isDict) : [];
  return records
    .map((record, i) => {
      const date = strictIsoDate(record.date);
      const isOver = record.resolved === true;
      const kind = t(record.entry_type === 'disease' ? 'disease' : 'pest');
      const severity = wordFor('level', text(record.severity), lang).toLowerCase();
      return {
        id: text(record.id) || String(i),
        date: date ?? '',
        title: text(record.name) || kind,
        about: [
          date && formatDate(date, lang, true),
          isOver ? t('resolved') : severity && t('severity', { level: severity }),
          text(record.treatment),
          text(record.notes),
        ].filter(Boolean).join(' · '),
        isOver,
      };
    })
    .sort((a, b) => Number(a.isOver) - Number(b.isOver) || b.date.localeCompare(a.date));
}
