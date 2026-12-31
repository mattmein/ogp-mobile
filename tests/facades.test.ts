import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawables } from '../src/core/geometry';
import { parsePlan, rawsOf } from '../src/core/plan';
import { type Opening, openingsOf, pointOn } from '../src/view3d/facades';
import { ringOf } from '../src/view3d/garden';
import { heightOf } from '../src/view3d/heights';
import { roofOf } from '../src/view3d/roofs';

const read = (path: string) => readFileSync(new URL(`./fixtures/${path}`, import.meta.url), 'utf8');
type Row = [kind: string, x: number, y: number, foot: number, width: number, height: number];
const golden = JSON.parse(read('golden/facades.json')) as Record<string, Record<string, Row[]>>;

const rowOf = ({ kind, wall, at, foot, width, height }: Opening): Row => {
  const { x, y } = pointOn(wall, at);
  return [kind === 'window' ? 'window' : 'door', x, y, foot, width, height];
};
const distance = (a: Row, b: Row) => (a[0] === b[0] ? Math.max(...[1, 2, 3, 4, 5].map((i) => Math.abs(Number(a[i]) - Number(b[i])))) : Infinity);

describe('doors and windows where the desktop puts them', () => {
  for (const [name, buildings] of Object.entries(golden)) {
    const plan = parsePlan(read(`plans/${name}.ogp`));
    const shapes = drawables(plan);
    const raws = rawsOf(plan);
    it.each(Object.keys(buildings))(`${name}: %s`, (id) => {
      const wanted = buildings[id] ?? [];
      const d = shapes.find((s) => s.id === id);
      const raw = raws.get(id);
      if (!d || !raw) throw new Error(id);
      const ridge = shapes.find((s) => s.id === raw.metadata?.ridge_item_id);
      const ring = ringOf(d);
      const roof = roofOf({
        kind: d.objectType, raw, ring, turn: d.turn, height: heightOf(raw, '2027-07-15') ?? 0, ridge: ridge?.kind === 'polyline' ? ridge.points : null,
      });
      if (!roof) throw new Error('no roof');
      const rows = openingsOf(d.objectType, ring, d.turn, roof, shapes).map(rowOf);
      expect(rows).toHaveLength(wanted.length);
      for (const row of wanted) expect(Math.min(...rows.map((r) => distance(r, row))), row.join(' ')).toBeLessThan(2);
    });
  }

  it('knows doors on every side, garages, sheds, two storeys and large panes', () => {
    const rows = Object.values(golden.facades ?? {});
    expect(rows).toHaveLength(12);
    expect(new Set(rows.flat().map((row) => row[4]))).toEqual(new Set([100, 110, 105, 190, 250, 80, 90, 60]));
  });
});
