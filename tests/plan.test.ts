import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { plantLabel, speciesLabel } from '../src/core/names';
import { isNewerVersion, parsePlan, PlanFormatError, plantPresent } from '../src/core/plan';

const dir = new URL('./fixtures/plans/', import.meta.url);
const read = (name: string) => readFileSync(new URL(`${name}.ogp`, dir), 'utf8');
const presence = JSON.parse(
  readFileSync(new URL('./fixtures/golden/presence.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string[]>>;

describe('parsePlan', () => {
  it.each(readdirSync(dir).map((f) => f.replace(/\.ogp$/, '')))('reads %s', (name) => {
    const plan = parsePlan(read(name));
    expect(plan.readOnly).toBe(false);
    expect(plan.canvas.width).toBeGreaterThan(0);
    for (const bed of plan.beds) {
      for (const id of bed.plantIds) expect(plan.plantById.get(id)?.bedId).toBe(bed.id);
    }
  });

  it('finds beds and plants, also inside groups', () => {
    const family = parsePlan(read('family-garden'));
    expect(family.plants).toHaveLength(61);
    expect(family.beds.map((b) => b.objectType)).toContain('RAISED_BED');
    const edge = parsePlan(read('edge-cases'));
    const grouped = edge.beds.find((b) => b.name === 'Gruppenbeet');
    expect(grouped?.plantIds).toHaveLength(2);
    expect(edge.beds.map((b) => b.name)).toContain('Topf in Gruppe');
    expect(edge.hiddenLayers.size).toBe(1);
  });

  it('hides the same plants on a plan date as the desktop', () => {
    for (const [name, days] of Object.entries(presence)) {
      const plan = parsePlan(read(name));
      for (const [day, hidden] of Object.entries(days)) {
        const ours = plan.plants.filter((p) => !plantPresent(p, day)).map((p) => p.id);
        expect(ours.sort(), day).toEqual(hidden);
      }
    }
  });

  it('refuses what is not a plan and never writes a newer format', () => {
    expect(() => parsePlan('kein json')).toThrow(PlanFormatError);
    expect(() => parsePlan('{"a":1}')).toThrow(PlanFormatError);
    expect(parsePlan('{"version":"1.6","objects":[]}').readOnly).toBe(true);
    expect(isNewerVersion('1.5')).toBe(false);
    expect(isNewerVersion('1.10')).toBe(true);
    expect(isNewerVersion('2.0')).toBe(true);
    expect(isNewerVersion('alt')).toBe(false);
  });
});

describe('speciesLabel', () => {
  it('translates library names only', () => {
    const tomato = { scientificName: 'Solanum lycopersicum', commonName: 'Tomato' };
    expect(speciesLabel(tomato, 'de')).toBe('Tomate');
    expect(speciesLabel(tomato, 'en')).toBe('Tomato');
    expect(speciesLabel({ ...tomato, commonName: 'Omas Harzfeuer' }, 'de')).toBe('Omas Harzfeuer');
  });
});

describe('trees of one name', () => {
  const tree = (item_id: string, center_x: number, name = '') => ({
    item_id,
    object_type: 'TREE',
    name,
    center_x,
    metadata: { plant_species: { common_name: 'Apple', scientific_name: 'Malus domestica' } },
  });
  const labels = (objects: unknown[]) => {
    const plan = parsePlan(JSON.stringify({ objects }));
    return Object.fromEntries(plan.plants.map((plant) => [plant.id, plantLabel(plant, 'en')]));
  };

  it('are numbered from left to right, whatever their order in the file', () => {
    const [a, b] = [tree('a', 500), tree('b', 100)];
    expect(labels([a, b])).toEqual({ a: 'Apple 2', b: 'Apple 1' });
    expect(labels([b, a])).toEqual(labels([a, b]));
  });

  it('are numbered together when only one of them carries the name in the file', () => {
    expect(labels([tree('a', 1), tree('b', 2, 'Apple')])).toEqual({ a: 'Apple 1', b: 'Apple 2' });
  });

  it('need no number when there is one, or when the gardener has named them', () => {
    expect(labels([tree('a', 1)])).toEqual({ a: 'Apple' });
    expect(labels([tree('a', 1, 'Boskoop'), tree('b', 2, 'Elstar')])).toEqual({
      a: 'Boskoop',
      b: 'Elstar',
    });
  });
});
