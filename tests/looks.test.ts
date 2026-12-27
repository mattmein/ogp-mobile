import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlan } from '../src/core/plan';
import type { PlanModel, RawObject } from '../src/core/types';
import { heightOf, surfaceOf } from '../src/view3d/heights';
import { lookOf, seasonOf, spriteOf } from '../src/view3d/looks';

/** Written by the desktop's own code: tools/plant_looks.py. */
const golden = JSON.parse(
  readFileSync(new URL('./fixtures/golden/looks.json', import.meta.url), 'utf8'),
) as {
  sprites: [string, string, string | null, string][];
  days: string[];
  seasons: Record<string, [string, [number, number, number, number][]]>;
  plans: Record<string, Record<string, [string, number | null, number | null, number]>>;
};
const plans = new Map(
  Object.keys(golden.plans).map((name) => [
    name,
    parsePlan(readFileSync(new URL(`./fixtures/plans/${name}.ogp`, import.meta.url), 'utf8')),
  ]),
);
const rawsOf = (plan: PlanModel) => {
  const all = new Map<string, RawObject>();
  const walk = (raw: RawObject) => {
    if (raw.item_id) all.set(raw.item_id, raw);
    raw.children?.forEach(walk);
  };
  plan.objects.forEach(walk);
  return all;
};

describe('looks', () => {
  it('finds the same row as the desktop for every name', () => {
    const wrong = golden.sprites.filter(([type, name, category, expected]) => {
      return spriteOf(type, name, category) !== expected;
    });
    expect(wrong).toEqual([]);
  });

  it.each([...plans])('gives the plants of %s the form, height and ground of the desktop', (name, plan) => {
    const raws = rawsOf(plan);
    for (const [id, [sprite, young, old, base]] of Object.entries(golden.plans[name] ?? {})) {
      const raw = raws.get(id);
      const plant = plan.plantById.get(id);
      if (!raw) throw new Error(id);
      if (sprite && plant) {
        const own = String(raw.plant_species ?? '');
        const category = (raw.plant_category as string | undefined) ?? null;
        expect(spriteOf(plant.objectType, own, category), id).toBe(sprite);
        const bed = raws.get(plant.bedId ?? '');
        expect(surfaceOf(bed, '2027-05-15'), id).toBeCloseTo(base, 3);
      }
      expect(heightOf(raw, '2027-05-15') ?? 0, `${id} young`).toBeCloseTo(young ?? 0, 3);
      expect(heightOf(raw, '2030-09-15') ?? 0, `${id} old`).toBeCloseTo(old ?? 0, 3);
    }
  });

  it('knows the seasons of the desktop', () => {
    const wrong: unknown[] = [];
    for (const [key, [id, states]] of Object.entries(golden.seasons)) {
      const plan = plans.get(key.split(' ')[0] ?? '');
      const plant = plan?.plantById.get(id);
      const raw = plan && rawsOf(plan).get(id);
      if (!plan || !plant || !raw) throw new Error(key);
      golden.days.forEach((day, i) => {
        const { leaves, autumn, bloom, ripe } = seasonOf(lookOf(raw, plant), plant, plan, day);
        const ours = [leaves, autumn, bloom, ripe];
        const theirs = states[i] ?? [];
        if (ours.some((v, k) => Math.abs(v - (theirs[k] ?? 9)) > 0.03)) {
          wrong.push([key, day, ours.map((v) => Number(v.toFixed(2))).join(), theirs.join()]);
        }
      });
    }
    expect(wrong).toEqual([]);
  });
});
