import { readdirSync, readFileSync } from 'node:fs';
import { type BufferGeometry, Color, InstancedMesh, Matrix4, type Mesh, type MeshLambertMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { drawables } from '../src/core/geometry';
import { parsePlan } from '../src/core/plan';
import data from '../src/data/looks.json';
import { buildGround, buildPlants, type Layer, levelsOf, spotsOf } from '../src/view3d/garden';
import type { Look } from '../src/view3d/looks';
import { clip } from '../src/view3d/mesh';
import { buildPlant, FORM_NAMES } from '../src/view3d/plants';

const looks = { ...data.species, ...data.groups } as unknown as Record<string, Look>;
const SEASONS = {
  summer: { leaves: 1, autumn: 0, bloom: 1, ripe: 1 },
  spring: { leaves: 0.25, autumn: 0, bloom: 1, ripe: 0 },
  winter: { leaves: 0, autumn: 0, bloom: 0, ripe: 0 },
};
const PLANS = readdirSync(new URL('./fixtures/plans/', import.meta.url)).filter((name) => name.endsWith('.ogp'));
const open = (name: string) => {
  const plan = parsePlan(readFileSync(new URL(`./fixtures/plans/${name}`, import.meta.url), 'utf8'));
  const shapes = drawables(plan);
  return { plan, shapes };
};
const pointsOf = (geometry: BufferGeometry) => {
  const position = geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
};
const trianglesOf = (layer: Layer) =>
  layer.group.children.reduce((sum, child) => {
    const count = child instanceof InstancedMesh ? child.count : 1;
    return sum + (pointsOf((child as Mesh).geometry).length / 3) * count;
  }, 0);

describe('plant forms', () => {
  it('has a form for every row of the table', () => {
    const unknown = Object.entries(looks).filter(([, look]) => !FORM_NAMES.includes(look.form));
    expect(unknown).toEqual([]);
  });

  it.each(Object.keys(looks))('builds %s sound, slim and in its measure', (stem) => {
    const look = looks[stem];
    if (!look) throw new Error(stem);
    for (const [name, season] of Object.entries(SEASONS)) {
      for (const h of [0.6, 2, 5]) {
        const mesh = buildPlant(look, season, h, 0);
        const points = pointsOf(mesh.geometry());
        expect(points.every((p) => [p.x, p.y, p.z].every(Number.isFinite)), name).toBe(true);
        expect(mesh.triangles, `${name} ${h}`).toBeLessThan(3500);
        if (name !== 'summer') continue;
        const reach = Math.max(...points.map((p) => Math.hypot(p.x, p.y)));
        const top = Math.max(...points.map((p) => p.z)) / h;
        expect(reach, `reach ${h}`).toBeLessThan(1.21);
        expect(top, `top ${h}`).toBeLessThan(1.06);
        if (['grass', 'cup', 'pads'].includes(look.form)) continue;
        expect(reach, `reach ${h}`).toBeGreaterThan(0.79);
        expect(top, `top ${h}`).toBeGreaterThan(0.94);
      }
    }
  });
});

describe('the garden', () => {
  const colorOf = () => new Color('#ffffff');

  it.each(PLANS)('puts every present plant of %s where it stands', (name) => {
    const { plan, shapes } = open(name);
    const day = '2027-07-15';
    const spots = spotsOf(plan, shapes, day);
    expect(spots.size).toBe(shapes.filter((d) => d.role === 'plant').length);
    const layer = buildPlants(plan, spots, { day, highlights: new Map(), absent: new Set(), focusBedId: null, colorOf });
    const seen = new Set<string>();
    for (const child of layer.group.children) {
      if (!(child instanceof InstancedMesh)) continue;
      for (let i = 0; i < child.count; i += 1) {
        const id = layer.idAt(child, i);
        const spot = spots.get(id ?? '');
        if (!id || !spot) throw new Error(`nobody at ${i}`);
        seen.add(id);
        const place = new Matrix4();
        child.getMatrixAt(i, place);
        const at = new Vector3().setFromMatrixPosition(place);
        expect([at.x, at.y, at.z]).toEqual([spot.x, spot.y, spot.z].map((n) => expect.closeTo(n, 2)));
      }
    }
    expect(seen.size).toBe(spots.size);

    const ground = buildGround(plan, shapes, day);
    for (const child of ground.group.children) {
      const points = pointsOf((child as Mesh).geometry);
      expect(points.every((p) => [p.x, p.y, p.z].every(Number.isFinite))).toBe(true);
    }
    // A phone draws this with ease; a plan that needs more needs a coarser model.
    expect(trianglesOf(layer) + trianglesOf(ground)).toBeLessThan(200_000);
  });

  it('keeps surfaces that meet far enough apart to be told from afar', () => {
    for (const name of PLANS) {
      const flat = open(name).shapes.filter((d) => d.kind !== 'text' && d.role !== 'plant');
      const levels = levelsOf(flat);
      expect(Math.max(...levels.values()), name).toBeLessThan(13);
    }
    const circle = (id: string, x: number) => ({ ...open('balcony.ogp').shapes[0], id, kind: 'circle', center: { x, y: 0 }, radius: 10 });
    const row = [circle('a', 0), circle('b', 15), circle('c', 60)] as Parameters<typeof levelsOf>[0];
    expect([...levelsOf(row).values()]).toEqual([1, 2, 1]);
  });

  it('shows one bed alone, leaves out what is not there and marks what is due', () => {
    const { plan, shapes } = open('family-garden.de.ogp');
    const day = '2027-07-15';
    const spots = spotsOf(plan, shapes, day);
    const bed = plan.beds.find((b) => b.plantIds.length > 2);
    if (!bed) throw new Error('no bed');
    const [gone = '', due = ''] = bed.plantIds;
    const layer = buildPlants(plan, spots, {
      day, highlights: new Map([[due, ['harvest']]]), absent: new Set([gone]), focusBedId: bed.id, colorOf,
    });
    const ids = layer.group.children.flatMap((child) =>
      child instanceof InstancedMesh ? Array.from({ length: child.count }, (_, i) => layer.idAt(child, i)) : [],
    );
    expect(ids.filter((id) => id !== null).sort()).toEqual(bed.plantIds.filter((id) => id !== gone).sort());
    expect([...layer.shown].sort()).toEqual(bed.plantIds.filter((id) => id !== gone).sort());
    expect(ids.filter((id) => id === null)).toHaveLength(1); // the plate under the one that is due
  });
});

describe('a glasshouse', () => {
  const { plan, shapes } = open('family-garden.ogp');
  const house = shapes.find((d) => d.objectType === 'GREENHOUSE');
  const bed = shapes.find((d) => d.role === 'bed' && d.kind === 'polygon');
  if (house?.kind !== 'polygon' || bed?.kind !== 'polygon') throw new Error('nothing to look into');
  const middleOf = (points: { x: number; y: number }[]) => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  });
  const [from, to] = [middleOf(bed.points), middleOf(house.points)];
  // The bed, moved to where the glasshouse stands.
  const inside = { ...bed, points: bed.points.map((p) => ({ x: p.x + to.x - from.x, y: p.y + to.y - from.y })) };
  const ground = buildGround(plan, shapes.map((d) => (d === bed ? inside : d)), '2027-07-15');
  ground.group.updateMatrixWorld(true);

  it('lets a finger through to the bed in it', () => {
    for (const lean of [0, -0.4, 0.4]) {
      const ray = new Raycaster(new Vector3(to.x - lean * 1000, to.y, 1000), new Vector3(lean, 0, -1).normalize());
      const [first] = ray.intersectObject(ground.group, true);
      expect(first && ground.idAt(first.object, undefined)).toBe(bed.id);
    }
  });

  it('is clear, and only its bars throw a shadow', () => {
    const clear = ground.group.children.filter((child) => ((child as Mesh).material as MeshLambertMaterial).transparent) as Mesh[];
    expect(clear).toHaveLength(1);
    expect(clear[0]?.castShadow).toBe(false);
    const top = Math.max(...pointsOf((clear[0] as Mesh).geometry).map((p) => p.z));
    expect(top).toBeCloseTo(220, 0);
  });
});

describe('clip', () => {
  it('keeps the side it is asked for', () => {
    const square = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
    const xs = clip(square, (p) => p.x - 1).map((p) => p.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([1, 4]);
    expect(clip(square, (p) => p.x - 9)).toEqual([]);
  });
});
