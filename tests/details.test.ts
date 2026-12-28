import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlan, rawsOf } from '../src/core/plan';
import type { Lang } from '../src/core/types';
import { formatSince, translator, wordFor } from '../src/i18n';
import { troublesOf } from '../src/core/troubles';
import { openFirst, plantFacts, troubleText } from '../src/ui/details';

const TODAY = '2027-07-10';
const PLANT = 'p1';
const planWith = (plant: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  parsePlan(JSON.stringify({ version: '1.4', objects: [{ type: 'circle', item_id: PLANT, object_type: 'PERENNIAL', ...plant }], ...more }));
const factsOf = (plant: Record<string, unknown>, lang: Lang = 'de') =>
  Object.fromEntries(
    plantFacts(planWith(plant), PLANT, TODAY, lang, translator(lang)).map((group) => [
      group.title,
      { ...Object.fromEntries(group.facts.map((fact) => [fact.label, fact.value])), ...(group.notes && { notes: group.notes }) },
    ]),
  );
const species = (record: Record<string, unknown>) => ({ metadata: { plant_species: record } });

describe('the page of a plant', () => {
  it('shows what the gardener has noted', () => {
    const plant_instance = {
      variety_cultivar: ' Topaz ', planting_date: '2023-11-04', removal_date: null, current_height_cm: 240,
      current_spread_cm: null, notes: 'Im Februar schneiden.', custom_fields: { Unterlage: 'M9', Leer: '' },
    };
    expect(factsOf({ metadata: { plant_instance }, spacing_radius_cm: 75 })).toEqual({
      thisPlant: {
        Sorte: 'Topaz', Gepflanzt: '4. Nov. 2023 (vor 3 Jahren)', 'Höhe jetzt': '2,4 m', Pflanzabstand: '150 cm',
        Unterlage: 'M9', notes: 'Im Februar schneiden.',
      },
    });
  });

  it('says what the species needs, in both languages', () => {
    const record = {
      sun_requirement: 'full_sun', water_needs: 'medium', nutrient_demand: 'heavy', n_demand: 'high', p_demand: 'low',
      ph_min: 6, ph_max: 6.8, frost_tolerance: 'tender', hardiness_zone_min: 4, hardiness_zone_max: 11,
    };
    expect(factsOf(species(record)).care).toEqual({
      Licht: 'Volle Sonne', Wasserbedarf: 'Mittel', Nährstoffe: 'Starkzehrer · N\u00a0hoch, P\u00a0niedrig',
      'pH-Wert des Bodens': '6–6,8', Frost: 'Frostempfindlich · Zone 4–11',
    });
    expect(factsOf(species(record), 'en').care).toMatchObject({ Light: 'Full sun', 'Soil pH': '6–6.8', Frost: 'Tender · zone 4–11' });
  });

  it('writes ranges and lengths the way one says them', () => {
    const record = { min_height_cm: 60, max_height_cm: 200, min_spread_cm: 45, max_spread_cm: 45, seed_depth_cm: 0.6,
      min_germination_temp_c: 0, days_to_germination_min: 5, days_to_germination_max: null };
    expect(factsOf(species(record))).toEqual({
      sowing: { Saattiefe: '0,6 cm', 'Keimt bei': 'ab 0 °C', Keimdauer: 'ab 5 Tage' },
      species: { Höhe: '0,6–2 m', Breite: '45 cm' },
    });
  });

  it('leaves out what nobody knows, and survives nonsense', () => {
    expect(factsOf(species({ sun_requirement: 'unknown', family: '', ph_min: 0, ph_max: 0, edible_parts: 'x', functions: null }))).toEqual({});
    expect(factsOf({ metadata: { plant_species: 7, plant_instance: [] } })).toEqual({});
    expect(factsOf(species({ cycle: 'every_other_year', flower_type: 'hermaphrodite' }))).toEqual({
      species: { Lebensdauer: 'every other year' },
    });
  });

  it('has a word for everything in the example plans', () => {
    const plans = new URL('./fixtures/plans/', import.meta.url);
    const kinds: Record<string, string> = {
      sun_requirement: 'sun', water_needs: 'level', n_demand: 'level', p_demand: 'level', k_demand: 'level',
      nutrient_demand: 'nutrients', frost_tolerance: 'frost', cycle: 'cycle', growth_rate: 'growth',
      pollination_type: 'pollination', flower_type: 'flower', edible_parts: 'parts', functions: 'uses',
    };
    const unknown = new Set<string>();
    for (const name of readdirSync(plans).filter((file) => file.endsWith('.ogp'))) {
      const plan = parsePlan(readFileSync(new URL(name, plans), 'utf8'));
      const raws = rawsOf(plan);
      for (const { id } of plan.plants) {
        const record = (raws.get(id)?.metadata?.plant_species ?? {}) as Record<string, unknown>;
        for (const [key, kind] of Object.entries(kinds)) {
          for (const token of [record[key]].flat()) {
            if (typeof token !== 'string' || !token || token === 'unknown') continue;
            if (wordFor(kind, token, 'de') === token.replaceAll('_', ' ')) unknown.add(`${kind}.${token}`);
          }
        }
      }
    }
    expect([...unknown]).toEqual([]);
  });

  it('lists pests and diseases, the open ones first', () => {
    const records = [
      { id: 'a', date: '2026-08-02', entry_type: 'disease', name: 'Apfelschorf', severity: 'low', resolved: true },
      { id: 'b', date: '2026-05-12', entry_type: 'pest', name: '', severity: 'high', treatment: 'Schmierseife', resolved: false },
    ];
    const plan = planWith({}, { pest_disease_logs: { [PLANT]: { target_id: PLANT, records }, other: 3 } });
    const shown = openFirst(troublesOf(plan.pestLogs, [PLANT])).map(({ entry }) => troubleText(entry, 'de', translator('de')));
    expect(shown.map(({ title, about }) => [title, about])).toEqual([
      ['Schädling', '12. Mai 2026 · Befall hoch · Schmierseife'],
      ['Apfelschorf', '2. Aug. 2026 · erledigt'],
    ]);
    expect(troublesOf(plan.pestLogs, ['other', 'nobody'])).toEqual([]);
  });

  it('counts time in the largest unit that says enough', () => {
    expect(formatSince('2027-07-10', TODAY, 'de')).toBe('heute');
    expect(formatSince('2027-06-20', TODAY, 'de')).toBe('vor 20 Tagen');
    expect(formatSince('2026-04-15', TODAY, 'de')).toBe('vor 14 Monaten');
    expect(formatSince('2027-10-20', TODAY, 'en')).toBe('in 3 months');
  });
});
