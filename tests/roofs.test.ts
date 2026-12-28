import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawables } from '../src/core/geometry';
import { parsePlan } from '../src/core/plan';
import { rawsOf, ringOf } from '../src/view3d/garden';
import { heightOf } from '../src/view3d/heights';
import { roofOf } from '../src/view3d/roofs';

const read = (path: string) => readFileSync(new URL(`./fixtures/${path}`, import.meta.url), 'utf8');
type Golden = Record<string, Record<string, { height: number; walls: number[][]; roof: number[][] }>>;
const golden = JSON.parse(read('golden/roofs.json')) as Golden;

describe('roofs as the desktop builds them', () => {
  for (const [name, buildings] of Object.entries(golden)) {
    const plan = parsePlan(read(`plans/${name}.ogp`));
    const shapes = drawables(plan);
    const raws = rawsOf(plan);
    it.each(Object.keys(buildings))(`${name}: %s`, (id) => {
      const wanted = buildings[id];
      const d = shapes.find((s) => s.id === id);
      const raw = raws.get(id);
      if (!wanted || !d || !raw) throw new Error(id);
      const height = heightOf(raw, '2027-07-15') ?? 0;
      expect(height).toBeCloseTo(wanted.height, 1);
      const ridge = shapes.find((s) => s.id === raw.metadata?.ridge_item_id);
      const roof = roofOf({
        kind: d.objectType, raw, ring: ringOf(d), turn: d.turn, height, ridge: ridge?.kind === 'polyline' ? ridge.points : null,
      });
      if (!roof) throw new Error('no roof');
      for (const [x = 0, y = 0, z] of wanted.walls) expect(Math.abs(roof.wallTop({ x, y }) - (z ?? 0))).toBeLessThan(2);
      for (const [x = 0, y = 0, z] of wanted.roof) expect(Math.abs(roof.top({ x, y }) - (z ?? 0))).toBeLessThan(2.5);
      // It reaches as far past the walls: a few centimetres are the desktop's rougher search.
      const far = (axis: 'x' | 'y', at: 0 | 1, pick: typeof Math.max) =>
        pick(...roof.outline.map((p) => p[axis])) - pick(...wanted.roof.map((p) => p[at] ?? 0));
      for (const gap of [far('x', 0, Math.max), far('x', 0, Math.min), far('y', 1, Math.max), far('y', 1, Math.min)]) {
        expect(Math.abs(gap)).toBeLessThan(4);
      }
    });
  }

  it('knows every kind in the made-up plan', () => {
    expect(Object.keys(golden.roofs ?? {}).length).toBe(21);
  });
});
