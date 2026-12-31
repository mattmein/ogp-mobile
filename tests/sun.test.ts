import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { areaOf, boundsOf, drawables, type Point } from '../src/core/geometry';
import { parsePlan, type Place, placeOf } from '../src/core/plan';
import { contour, smoothed } from '../src/sun/bands';
import { type Scene, sceneOf } from '../src/sun/casters';
import { type Caster, type Grid, sunHours } from '../src/sun/hours';
import { gardenHours, gridFor, sunMapOf } from '../src/sun/map';
import { daylight, type Sun, sunAt } from '../src/sun/position';

const read = (path: string) => readFileSync(new URL(`./fixtures/${path}`, import.meta.url), 'utf8');
const planOf = (name: string) => parsePlan(read(`plans/${name}.ogp`));
type Day = { grid: [number, number]; hours: number[][]; plants: Record<string, number> };
const golden = JSON.parse(read('golden/sun.json')) as Record<string, { place: [number, number]; days: Record<string, Day> }>;

function resultOf<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
const BERLIN: Place = { latitude: 52.52, longitude: 13.405, north: 0 };
const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;

describe('the sun', () => {
  it('stands where the almanac says', () => {
    const noon = sunAt(BERLIN, Date.parse('2027-06-21T11:08:00Z'));
    expect(noon.elevation).toBeCloseTo(60.9, 1);
    expect(noon.azimuth).toBeCloseTo(180, 0);
    expect(sunAt({ ...BERLIN, north: 30 }, Date.parse('2027-06-21T11:08:00Z')).azimuth).toBeCloseTo(210, 0);
  });

  it('is up as long as the day', () => {
    expect(daylight(BERLIN, '2027-06-15').length / 4).toBeCloseTo(16.6, 0);
    expect(daylight(BERLIN, '2027-12-15').length / 4).toBeCloseTo(7.4, 0);
    expect(daylight({ ...BERLIN, latitude: 78 }, '2027-12-15')).toEqual([]);
  });
});

/** The desktop's crowns are as dense in winter as in summer. */
const inFullLeaf = (scene: Scene, plants: ReadonlyMap<string, unknown>): Scene => ({
  ...scene,
  casters: scene.casters.map((caster) => (plants.has(caster.id) ? { ...caster, through: 0 } : caster)),
});

describe('hours of sun as the desktop counts them', () => {
  const cases = Object.entries(golden).flatMap(([name, { place, days }]) =>
    Object.entries(days).map(([day, wanted]) => ({ name, day, place, wanted })),
  );
  it.each(cases)('$name on $day', ({ name, day, place, wanted }) => {
    const plan = planOf(name);
    const shapes = drawables(plan);
    const suns = daylight({ latitude: place[0], longitude: place[1], north: plan.northAngle }, day);
    const scene = inFullLeaf(sceneOf(plan, shapes, day), plan.plantById);
    const [cols, rows] = wanted.grid;
    const { hours, hidden } = resultOf(gardenHours(scene, suns, { x: 0, y: 0, cell: 10, cols, rows }));

    const beds = scene.beds.map(({ ring }) => boundsOf([{ kind: 'polygon', points: ring }]));
    const isInBed = (x: number, y: number) => beds.some((b) => x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY);
    const gaps = wanted.hours.flatMap((row, r) => row.flatMap((tenths, c) => {
      const [col, at] = [3 + 7 * c, (3 + 7 * r) * cols + 3 + 7 * c];
      if (hidden[at] || isInBed(col * 10 + 5, (3 + 7 * r) * 10 + 5)) return [];
      return [Math.abs((hours[at] ?? 0) - tenths / 10)];
    }));
    expect(gaps.length).toBeGreaterThan(50);
    expect(mean(gaps)).toBeLessThan(0.16);
    expect(gaps.filter((gap) => gap > 1).length / gaps.length).toBeLessThan(0.025);

    // The desktop's own estimate for a plant: on its soil, and neither it nor its bed in the way.
    const ids = Object.keys(wanted.plants).filter((_, i) => i % 9 === 0);
    const plants = ids.map((id) => {
      const box = boundsOf(shapes.filter((d) => d.id === id)) ?? boundsOf([{ kind: 'polygon', points: [{ x: 0, y: 0 }] }]);
      const [x, y] = [Math.floor((box.minX + box.maxX) / 20) * 10, Math.floor((box.minY + box.maxY) / 20) * 10];
      const mine = scene.beds.filter((bed) => bed.id === plan.plantById.get(id)?.bedId).map((bed) => bed.floor)[0] ?? 0;
      const others = scene.casters.filter((c) => c.id !== id && !scene.beds.some((bed) => bed.id === c.id && bed.floor === mine));
      const [found = 0] = resultOf(sunHours({ x, y, cell: 10, cols: 1, rows: 1 }, suns, others.map((c) => ({ ...c, own: null })), mine));
      return Math.abs(found - (wanted.plants[id] ?? 0) / 10);
    });
    if (plants.length) expect(mean(plants)).toBeLessThan(0.3);
  });
});

describe('shadows', () => {
  const noon: Sun = { elevation: 45, azimuth: 180, x: 0, y: 1 };
  const square = (x: number, y: number, size: number): Point[] => [
    { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size },
  ];
  const block = (ring: Point[], height: number, through: Caster['through'] = 0, own: Point[] | null = null): Caster => ({
    id: 'a', through, own,
    parts: [{ foot: ring.map((p) => ({ ...p, z: 0 })), head: ring.map((p) => ({ ...p, z: height })) }],
  });
  const grid: Grid = { x: 0, y: 0, cell: 10, cols: 5, rows: 8 };
  /** From north to south, as on a map: what is left of a quarter of an hour. */
  const picture = (casters: Caster[], floor = 0) => {
    const hours = resultOf(sunHours(grid, [noon], casters, floor));
    return Array.from({ length: grid.rows }, (_, i) =>
      Array.from({ length: grid.cols }, (_, col) => Math.round((hours[(grid.rows - 1 - i) * grid.cols + col] ?? 0) * 40)).join(' '),
    );
  };

  it('fall north at noon, as long as the thing is high', () => {
    expect(picture([block(square(10, 10, 20), 30)])).toEqual([
      '10 10 10 10 10', '10 10 10 10 10', '10 0 0 10 10', '10 0 0 10 10', '10 0 0 10 10', '10 0 0 10 10', '10 0 0 10 10', '10 10 10 10 10',
    ]);
  });
  it('of half-open things add up, a solid one stays black', () => {
    const half = block(square(10, 10, 20), 30, 0.5);
    expect(picture([half])[5]).toBe('10 5 5 10 10');
    expect(picture([half, half])[5]).toBe('10 3 3 10 10');
    expect(picture([half, block(square(10, 10, 20), 30)])[5]).toBe('10 0 0 10 10');
  });
  it('of a plant leave its own place out', () => {
    const ring = square(10, 10, 20);
    expect(picture([block(ring, 30, 0, ring)]).slice(2, 7)).toEqual(['10 0 0 10 10', '10 0 0 10 10', '10 0 0 10 10', '10 10 10 10 10', '10 10 10 10 10']);
  });
  it('are shorter on a raised bed', () => {
    expect(picture([block(square(10, 10, 20), 30)], 20)[3]).toBe('10 10 10 10 10');
    expect(picture([block(square(10, 10, 20), 30)], 20)[4]).toBe('10 0 0 10 10');
    expect(picture([block(square(10, 10, 20), 30)], 30)[6]).toBe('10 10 10 10 10');
  });
  it('of an angled house leave its inner corner to the sun', () => {
    const ell = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 60 }, { x: 0, y: 60 }];
    expect(picture([block(ell, 10)])).toEqual([
      '10 10 10 10 10', '0 10 10 10 10', '0 10 10 10 10', '0 10 10 10 10', '0 10 10 10 10', '0 10 10 10 10', '0 0 0 0 0', '0 0 0 0 0',
    ]);
  });
});

describe('trees in winter', () => {
  const plan = planOf('family-garden');
  const shapes = drawables(plan);
  const throughOf = (day: string, name: string) =>
    sceneOf(plan, shapes, day).casters.find((c) => plan.plantById.get(c.id)?.commonName.includes(name))?.through;

  it('let half of the sun through once they are bare', () => {
    expect(throughOf('2027-07-15', 'Birch')).toBe(0);
    expect(throughOf('2027-12-15', 'Birch')).toBe(0.5);
    const autumn = Number(throughOf('2027-11-15', 'Birch'));
    expect(autumn).toBeGreaterThan(0.1);
    expect(autumn).toBeLessThan(0.5);
  });
  it('stay dense where the leaves stay', () => {
    const forest = planOf('japanese-garden');
    const pine = forest.plants.find((plant) => /pine/i.test(plant.commonName));
    const winter = sceneOf(forest, drawables(forest), '2027-12-15').casters.find((c) => c.id === pine?.id);
    expect(pine && winter?.through).toBe(0);
  });
});

describe('areas of equal sun', () => {
  const grid: Grid = { x: 0, y: 0, cell: 10, cols: 21, rows: 21 };
  const hoursBy = (at: (col: number, row: number) => number) => Float32Array.from({ length: 441 }, (_, i) => at(i % 21, Math.floor(i / 21)));
  /** Ten hours in the middle, an hour less with every cell away from it. */
  const hill = hoursBy((col, row) => 10 - Math.max(Math.abs(col - 10), Math.abs(row - 10)));

  it('are closed, with more sun on their left', () => {
    const [outer, ...others] = contour(hill, grid, 3);
    const [inner] = contour(hill, grid, 7);
    expect(others).toEqual([]);
    // Seven cells to every side of the middle, and three; the corners are cut.
    expect(areaOf(outer ?? []) / 100).toBeCloseTo(196, -1);
    expect(areaOf(inner ?? []) / 100).toBeCloseTo(36, -1);
    expect(contour(hill, grid, 11)).toEqual([]);
  });
  it('have holes that run the other way round', () => {
    const areas = contour(hill.map((n) => 10 - n), grid, 5).map(areaOf);
    expect(areas).toHaveLength(2);
    expect(Math.min(...areas) / 100).toBeCloseTo(-100, -1);
    expect(Math.max(...areas) / 100).toBeCloseTo(441, -2);
  });
  it('leave out what is no larger than a leaf', () => {
    const spot = hoursBy((col, row) => (Math.max(Math.abs(col - 10), Math.abs(row - 10)) < 2 ? 9 : 1));
    expect(contour(spot, grid, 8)).toEqual([]);
  });
  it('are smoothed without getting lighter or darker', () => {
    const flat = hoursBy(() => 5);
    expect([...smoothed(flat, grid)].every((n) => Math.abs(n - 5) < 1e-5)).toBe(true);
  });
});

describe('the sun map', () => {
  it('names only the areas that occur', async () => {
    const plan = planOf('family-garden');
    const place = placeOf(plan);
    if (!place) throw new Error('no place');
    const winter = await sunMapOf(plan, place, '2027-12-15', () => false);
    const summer = await sunMapOf(plan, place, '2027-06-15', () => false);
    expect(winter?.bands).toEqual([0, 2, 4, 6]);
    expect(summer?.bands.at(-1)).toBe(16);
    expect(await sunMapOf(plan, place, '2027-06-15', () => false)).toBe(summer);
  });
  it('needs a place on earth', () => {
    expect(placeOf(planOf('roofs'))).toBeNull();
    expect(placeOf(planOf('terraced-house-garden'))?.north).toBe(35);
  });
  it('takes larger cells for a very large plan', () => {
    const { cell, cols, rows } = gridFor({ minX: 0, minY: 0, maxX: 40_000, maxY: 30_000 });
    expect(cell).toBeGreaterThan(10);
    expect(cols * rows).toBeLessThan(210_000);
  });
});
