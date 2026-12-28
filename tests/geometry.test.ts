import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  boundsOf,
  boundsOfArea,
  type Drawable,
  drawables,
  hitTest,
  type Point,
} from '../src/core/geometry';
import { parsePlan } from '../src/core/plan';
import type { RawObject } from '../src/core/types';
import names from '../src/data/names.json';

type Golden = { kind: string; points: [number, number][]; radius?: number };
const golden = JSON.parse(
  readFileSync(new URL('./fixtures/golden/geometry.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, Golden>>;
const open = (name: string) =>
  parsePlan(readFileSync(new URL(`./fixtures/plans/${name}.ogp`, import.meta.url), 'utf8'));
const planOf = (objects: unknown[], more: object = {}) =>
  parsePlan(JSON.stringify({ version: '1.4', objects, ...more }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The same points the desktop's reference lists for a shape. */
function goldenPoints(d: Drawable): Point[] {
  switch (d.kind) {
    case 'circle':
      return [d.center];
    case 'ellipse': {
      const angle = (d.angle * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const { x, y } = d.center;
      return [
        d.center,
        { x: x + d.rx * cos, y: y + d.rx * sin },
        { x: x - d.ry * sin, y: y + d.ry * cos },
      ];
    }
    case 'text':
      return [d.anchor];
    default:
      return d.points;
  }
}

describe('drawables', () => {
  it.each(Object.keys(golden))('places every object of %s like the desktop', (name) => {
    const plan = open(name);
    const ours = new Map(drawables(plan).map((d) => [d.id, d]));
    const missing: string[] = [];
    for (const [itemId, expected] of Object.entries(golden[name] ?? {})) {
      const drawable = ours.get(itemId);
      if (!drawable) {
        missing.push(itemId);
        continue;
      }
      expect(drawable.kind, itemId).toBe(expected.kind);
      const points = goldenPoints(drawable);
      expect(points, itemId).toHaveLength(expected.points.length);
      const off = points.map((p, i) => {
        const [x, y] = expected.points[i] ?? [NaN, NaN];
        return Math.hypot(p.x - x, p.y - y);
      });
      expect(Math.max(...off), itemId).toBeLessThan(0.01);
      if (drawable.kind === 'circle') expect(drawable.radius).toBeCloseTo(expected.radius ?? NaN);
    }
    // Only the bed on the hidden layer.
    expect(missing).toEqual(name === 'edge-cases' ? [id(6)] : []);
  });

  it('keeps the file order and reads curves and text', () => {
    const edge = drawables(open('edge-cases'));
    expect(edge.slice(0, 5).map((d) => d.id)).toEqual([1, 2, 3, 4, 5].map(id));
    const [arc, bezier] = [edge[3], edge[4]];
    if (arc?.kind !== 'polyline' || bezier?.kind !== 'polyline') throw new Error('no curves');
    expect(arc.points[0]?.x).toBeCloseTo(1300 + 100 * Math.cos(Math.PI / 9));
    expect(arc.points.at(-1)?.y).toBeCloseTo(300 + 100 * Math.sin((220 * Math.PI) / 180));
    expect([bezier.points[0], bezier.points.at(-1)]).toEqual([
      { x: 1500, y: 200 },
      { x: 1700, y: 300 },
    ]);
    const text = edge.find((d) => d.kind === 'text');
    if (text?.kind !== 'text') throw new Error('no text');
    expect(text.lines).toEqual(['Ümläut & Zeile 1', 'Zeile 2 🍅']);
    expect(text.em).toBeCloseTo(37.33, 1); // 28 pt at 96 dpi
  });

  it('hides a group with its members and lets the group decide about their layer', () => {
    const layers = [
      { id: 'on', visible: true },
      { id: 'off', visible: false },
    ];
    const circle = (n: number, layer?: string) => ({
      type: 'circle', item_id: id(n), center_x: n, center_y: 0, radius: 5, layer_id: layer,
    });
    const group = (layer: string | undefined, ...children: unknown[]) => ({
      type: 'group', layer_id: layer, children,
    });
    const plan = planOf(
      [
        circle(1, 'off'),
        group('off', circle(2, 'on')),
        group('on', circle(3, 'off')),
        group('off', group('on', circle(4, 'on'))),
        group(undefined, circle(5, 'off')),
        circle(6),
      ],
      { layers },
    );
    expect(drawables(plan).map((d) => d.id)).toEqual([id(3), id(6)]);
  });

  it('turns a group without a stored pivot about its middle', () => {
    const plan = planOf([
      {
        type: 'group', x: 100, y: 0, rotation: 90,
        children: [
          { type: 'rectangle', item_id: id(1), x: 0, y: 0, width: 40, height: 20 },
          { type: 'group', children: [] },
        ],
      },
    ]);
    const box = boundsOf(drawables(plan));
    expect(box?.minX).toBeCloseTo(110);
    expect(box?.maxX).toBeCloseTo(130);
    expect(box?.minY).toBeCloseTo(-10);
    expect(box?.maxY).toBeCloseTo(30);
  });

  it('leaves out what it cannot read or does not show', () => {
    const plan = planOf([
      { type: 'circle', center_x: 'x', center_y: 1, radius: 2 },
      { type: 'circle', center_x: 1, center_y: 1, radius: 0 },
      { type: 'circle' },
      { type: 'ellipse', center_x: 1, center_y: 1, semi_x: -3 },
      { type: 'rectangle', x: 1, y: 1 },
      { type: 'polygon', points: [{ x: 1, y: 1 }, { x: 2 }, null] },
      { type: 'polygon', points: 'nope', rotation_angle: 5 },
      { type: 'polyline', points: [{ x: 1, y: 1 }] },
      { type: 'bezier', anchors: [{ x: 1, y: 1 }, { x: 2, y: 2 }], handles_in: [], handles_out: 7 },
      { type: 'arc', center_x: 1, center_y: 1, radius: 5 },
      { type: 'group', children: 'nope' },
      { type: 'group', children: [null, { type: 'circle' }], rotation: 'x' },
      { type: 'text', x: 1, y: 1, content: ' ' },
      { type: 'text', content: 5 },
      ...['background_image', 'construction_line', 'construction_circle', 'callout', 'journal_pin']
        .map((type) => ({ type, x: 1, y: 1, center_x: 1, center_y: 1, radius: 5 })),
      { type: 'from the future' },
      {},
    ]);
    expect(drawables(plan)).toEqual([]);
  });

  it('knows a look for every object type of the desktop', () => {
    const looks = Object.keys(names.types).map((objectType) => {
      const raw: RawObject = { type: 'circle', center_x: 0, center_y: 0, radius: 9, object_type: objectType };
      return [objectType, drawables(planOf([raw]))[0]?.category] as const;
    });
    const equipment = looks.filter(([, look]) => look === 'furniture').map(([type]) => type);
    expect(looks.every(([, look]) => look)).toBe(true);
    expect(equipment.filter((t) => !t.startsWith('GENERIC')).sort()).toEqual([
      'BBQ_GRILL', 'FIRE_PIT', 'GARDEN_JOURNAL_PIN', 'GARDEN_LIGHT', 'PARASOL', 'TRAMPOLINE',
      'WATER_TAP', 'WHEELBARROW',
    ]);
  });
});

describe('bounds', () => {
  it('surrounds a turned ellipse and nothing at all', () => {
    expect(boundsOf([])).toBeNull();
    const box = boundsOf([
      { kind: 'ellipse', center: { x: 10, y: 20 }, rx: 8, ry: 3, angle: 90 },
    ]);
    expect(box?.minX).toBeCloseTo(7);
    expect(box?.maxY).toBeCloseTo(28);
  });

  it('takes a bed together with its plants', () => {
    const plan = open('edge-cases');
    const all = drawables(plan);
    const box = boundsOfArea(all, plan, id(1));
    // The turned triangle's lowest corner, and the basil that hangs over its right side.
    expect(box?.minY).toBeCloseTo(46, 1);
    expect(box?.maxX).toBeCloseTo(419.78, 1);
    expect(boundsOfArea(all, plan, 'gone')).toBeNull();
  });
});

describe('hitTest', () => {
  const circle = (n: number, x: number, radius: number, type: string) => ({
    type: 'circle', item_id: id(n), center_x: x, center_y: 0, radius, object_type: type,
  });
  const all = drawables(
    planOf([
      { type: 'rectangle', item_id: id(1), x: -100, y: -50, width: 200, height: 100, object_type: 'GARDEN_BED' },
      { type: 'rectangle', item_id: id(9), x: -300, y: -300, width: 900, height: 900, object_type: 'LAWN' },
      circle(2, 50, 10, 'PERENNIAL'),
      circle(3, 80, 60, 'TREE'),
      circle(4, -60, 5, 'PERENNIAL'),
      circle(5, -60, 5, 'PERENNIAL'),
    ]),
  );

  it('prefers plants over beds over nothing', () => {
    expect(hitTest(all, -20, 0, 0)).toBe(id(1));
    expect(hitTest(all, -20, 200, 0)).toBeNull(); // the lawn
    expect(hitTest(all, -52, 0, 0)).toBe(id(1));
    expect(hitTest(all, -52, 0, 5)).toBe(id(5)); // near enough, and topmost of two
    expect(hitTest(all, -20, 55, 0)).toBeNull();
    expect(hitTest(all, -20, 55, 6)).toBe(id(1));
  });

  it('reaches a small plant below a crown', () => {
    expect(hitTest(all, 52, 0, 0)).toBe(id(2));
    expect(hitTest(all, 75, 0, 0)).toBe(id(3));
  });

  it('finds every plant of a real plan at its own middle', () => {
    const family = drawables(open('family-garden'));
    const plants = family.filter((d) => d.role === 'plant' && d.kind === 'circle');
    for (const d of plants) {
      if (d.kind === 'circle') expect(hitTest(family, d.center.x, d.center.y, 0)).toBe(d.id);
    }
  });
});
