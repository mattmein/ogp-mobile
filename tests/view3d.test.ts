import { readdirSync, readFileSync } from 'node:fs';
import {
  type BufferGeometry, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, type MeshLambertMaterial, Object3D, Raycaster, Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { drawables } from '../src/core/geometry';
import { parsePlan, rawsOf } from '../src/core/plan';
import data from '../src/data/looks.json';
import { buildGround, buildPlants, growPlants, gutters, type Layer, levelsOf, Nursery, ridgeTiles, ringOf, spotsOf } from '../src/view3d/garden';
import type { Look } from '../src/view3d/looks';
import { clip, Mesh as Model } from '../src/view3d/mesh';
import { buildPlant, foliageOf, FORM_NAMES } from '../src/view3d/plants';
import { roofOf } from '../src/view3d/roofs';
import { LEVELS, type Style } from '../src/view3d/style';
import { numberOf, patternOf, type SurfaceKind } from '../src/view3d/surfaces';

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
    return sum + ((child as Mesh).geometry.getAttribute('position').count / 3) * count;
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
    const layer = buildPlants(plan, spots, { day, highlights: new Map(), absent: new Set(), area: null, colorOf });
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
      day, highlights: new Map([[due, ['harvest']]]), absent: new Set([gone]), area: bed.id, colorOf,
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

describe('the levels of detail', () => {
  const [plainest, , , full] = LEVELS;
  const day = '2027-07-15';
  const options = { day, highlights: new Map(), absent: new Set<string>(), area: null, colorOf: () => new Color('#ffffff'), style: full };
  const idsOf = (layer: Layer) =>
    layer.group.children.flatMap((child) => (child instanceof InstancedMesh ? Array.from({ length: child.count }, (_, i) => layer.idAt(child, i)) : []));

  it.each(Object.keys(looks))('grows %s sound and in its measure', (stem) => {
    const look = looks[stem];
    if (!look) throw new Error(stem);
    for (const [name, season] of Object.entries(SEASONS)) {
      for (const [h, radius] of [[2, 25], [2.4, 250]] as const) {
        const mesh = buildPlant(look, season, h, 0, foliageOf(look, radius));
        const geometry = mesh.geometry();
        const { array, count } = geometry.getAttribute('position');
        expect(array.every(Number.isFinite), name).toBe(true);
        expect(geometry.getAttribute('normal').count, name).toBe(count);
        const { reach, top } = mesh.size();
        expect(reach, name).toBeLessThan(1.21);
        expect(top / h, name).toBeLessThan(1.06);
        if (name !== 'summer' || ['grass', 'cup', 'pads'].includes(look.form)) continue;
        expect(reach).toBeGreaterThan(0.79);
        expect(top / h).toBeGreaterThan(0.94);
      }
    }
  });

  it.each(PLANS)('shows all of %s, and a phone can draw it', (name) => {
    const { plan, shapes } = open(name);
    const spots = spotsOf(plan, shapes, day);
    const sizes = LEVELS.map((style) => {
      const layer = buildPlants(plan, spots, { ...options, style });
      expect(new Set(idsOf(layer))).toEqual(new Set(spots.keys()));
      return trianglesOf(layer) + trianglesOf(buildGround(plan, shapes, day, style));
    });
    expect(sizes[3]).toBeLessThan(800_000);
    expect(sizes[4]).toBeLessThan(1_600_000);
    // Each step down leaves something out, never adds to it.
    for (const [i, size] of sizes.slice(1).entries()) expect(size).toBeGreaterThanOrEqual(sizes[i] ?? 0);
  });

  it('marks what is to be done, and takes the models of the last month over', () => {
    const { plan, shapes } = open('family-garden.de.ogp');
    const spots = spotsOf(plan, shapes, day);
    const nursery = new Nursery();
    const highlights = new Map([...spots.keys()].map((id) => [id, ['harvest' as const]]));
    const july = buildPlants(plan, spots, { ...options, highlights, nursery });
    // A mark for every plant, and no finger meets it.
    expect(idsOf(july).filter((id) => id === null)).toHaveLength(spots.size);
    const again = buildPlants(plan, spots, { ...options, nursery });
    expect(idsOf(again)).not.toContain(null);
    const shapesOf = (layer: Layer) => new Set(layer.group.children.map((child) => (child as Mesh).geometry));
    expect([...shapesOf(again)].filter((shape) => !shapesOf(july).has(shape))).toEqual([]);
  });

  it('can be given up while it grows', () => {
    const { plan, shapes } = open('family-garden.de.ogp');
    const steps = growPlants(plan, spotsOf(plan, shapes, day), options);
    expect(steps.next().done).toBe(false);
    steps.return(null as never);
    expect(steps.next().done).toBe(true);
  });

  it('lets a finger meet a tree between its leaves, as on the lowest level', () => {
    const { plan, shapes } = open('family-garden.de.ogp');
    const spots = spotsOf(plan, shapes, day);
    const trees = [...spots].filter(([, spot]) => spot.radius > 90 && spot.height > 200);
    expect(trees.length).toBeGreaterThan(2);
    const [plain, fine] = [plainest, full].map((style) => {
      const layer = buildPlants(plan, spots, { ...options, style });
      layer.group.updateMatrixWorld(true);
      return trees.map(([id, { x, y, z, height, radius }]) =>
        Array.from({ length: 20 }, (_, i) => {
          const at = new Vector3(x + radius * 0.4 * Math.cos(i), y - 5000, z + height * (0.4 + i * 0.02));
          const hits = new Raycaster(at, new Vector3(0, 1, 0)).intersectObject(layer.group, true);
          return hits.some((hit) => layer.idAt(hit.object, hit.instanceId) === id);
        }));
    });
    expect(fine).toEqual(plain);
    expect(plain?.flat().filter(Boolean).length).toBeGreaterThan(trees.length * 14);
  });
});

describe('surfaces', () => {
  const day = '2027-07-15';
  const full: Style = LEVELS[3];
  const surfacesOf = (name: string, style = full) => {
    const { plan, shapes } = open(name);
    return buildGround(plan, shapes, day, style).group.children.flatMap((child) => {
      const surface = (child as Mesh).geometry.getAttribute('surface');
      return surface ? [surface] : [];
    });
  };
  const kindsIn = (name: string) => new Set(surfacesOf(name).flatMap((s) => Array.from({ length: s.count }, (_, i) => s.getZ(i))));

  it.each<[string, SurfaceKind[]]>([
    ['family-garden.de.ogp', ['plaster', 'tiles', 'shingles', 'boards', 'gravel', 'masonry', 'earth', 'glass']],
    ['mediterranean-courtyard.ogp', ['flagstone', 'terracotta', 'gravel']],
    ['modern-garden.ogp', ['slate', 'pebbles', 'plaster', 'glass']],
    ['terraced-house-garden.ogp', ['mulch', 'boards']],
    ['allotment.ogp', ['paving']],
  ])('%s is made of what the plan says', (name, kinds) => {
    const found = kindsIn(name);
    for (const kind of kinds) expect(found.has(numberOf({ kind })), kind).toBe(true);
  });

  it('are laid out in centimetres, and the plain view has none', () => {
    for (const name of PLANS) {
      for (const { array } of surfacesOf(name)) expect(array.every(Number.isFinite), name).toBe(true);
      expect(surfacesOf(name, LEVELS[0])).toEqual([]);
    }
    const wall = new Model(false, true);
    wall.paint({ kind: 'boards', isUpright: true }, () => wall.quad([0, 0, 0], [30, 40, 0], [30, 40, 90], [0, 0, 90], new Color('#ffffff')));
    const at = wall.geometry().getAttribute('surface');
    const [u, v] = [0, 1].map((k) => Array.from({ length: at.count }, (_, i) => at.array[i * 3 + k] ?? 0)) as [number[], number[]];
    expect([Math.max(...u) - Math.min(...u), Math.max(...v) - Math.min(...v)]).toEqual([expect.closeTo(90, 3), expect.closeTo(50, 3)]);
  });

  it('leaves out what is no surface to build with', () => {
    expect(patternOf({ fill_pattern: 'GRASS' })).toBeUndefined();
    expect(patternOf({ fill_pattern: 'SOLID' })).toBeUndefined();
    expect(patternOf({ fill_pattern: 7 })).toBeUndefined();
  });
});

describe('a pitched roof', () => {
  const { plan, shapes } = open('facades.ogp');
  const raws = rawsOf(plan);
  const partsOf = (index: number) => {
    const d = shapes.filter((s) => s.category === 'house')[index];
    if (!d) throw new Error(`${index}`);
    const [ring, raw] = [ringOf(d), raws.get(d.id) ?? {}];
    const height = Number(raw.metadata?.object_height_cm);
    const roof = roofOf({ kind: d.objectType, raw, ring, turn: d.turn, height, ridge: null });
    if (!roof) throw new Error('no roof');
    const [ridge, pipes] = [new Model(), new Model()];
    ridgeTiles(ridge, roof, new Color('#ffffff'));
    gutters(full.colors, pipes, ring, roof);
    return { ring, roof, height, ridge: pointsOf(ridge.geometry()), pipes: pointsOf(pipes.geometry()) };
  };
  const full: Style = LEVELS[3];

  it('has its ridge tiles on top, no higher than the building', () => {
    for (const index of [0, 1, 3]) {
      const { ridge, height } = partsOf(index);
      expect(ridge.length, `${index}`).toBeGreaterThan(100);
      expect(Math.max(...ridge.map((p) => p.z)), `${index}`).toBeLessThan(height + 0.5);
      expect(Math.min(...ridge.map((p) => p.z)), `${index}`).toBeGreaterThan(height - 25);
    }
  });

  it('has gutters along its eaves and none across its gables', () => {
    const { ring, pipes, roof } = partsOf(0);
    const [xs, ys] = [ring.map((p) => p.x), ring.map((p) => p.y)];
    const eave = Math.min(...roof.outline.map(roof.top));
    const high = pipes.filter((p) => p.z > eave - 20);
    // The ridge runs along x, so no gutter lies in the middle of y.
    const middle = (Math.min(...ys) + Math.max(...ys)) / 2;
    expect(high.length).toBeGreaterThan(50);
    expect(Math.min(...high.map((p) => Math.abs(p.y - middle)))).toBeGreaterThan(300);
    expect(Math.max(...pipes.map((p) => p.x)) - Math.min(...pipes.map((p) => p.x))).toBeLessThan(Math.max(...xs) - Math.min(...xs) + 80);
    expect(Math.min(...pipes.map((p) => p.z))).toBeCloseTo(0, 5);
  });
});

describe('a path', () => {
  it('has no gap where it bends', () => {
    const bend = new Model();
    bend.band([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 160, y: 80 }], 30, 0, 2, new Color('#ffffff'));
    const path = new Object3D();
    path.add(new Mesh(bend.geometry(), new MeshBasicMaterial({ side: DoubleSide })));
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * 2 * Math.PI;
      const at = new Vector3(100 + 10 * Math.cos(angle), 10 * Math.sin(angle), 50);
      expect(new Raycaster(at, new Vector3(0, 0, -1)).intersectObject(path, true).length, `${i}`).toBeGreaterThan(0);
    }
  });
});
