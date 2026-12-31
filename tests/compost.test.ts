import { describe, expect, it } from 'vitest';
import type { Point } from '../src/core/geometry';
import { compostBin } from '../src/view3d/compost';
import { Mesh } from '../src/view3d/mesh';
import { LEVELS } from '../src/view3d/style';
import { numberOf } from '../src/view3d/surfaces';

const box = (x: number, y: number, width: number, depth: number): Point[] => [
  { x, y }, { x: x + width, y }, { x: x + width, y: y + depth }, { x, y: y + depth },
];
type Corner = [number, number, number];
type Face = { corners: [Corner, Corner, Corner]; light: number };
function facesOf(ring: Point[], height = 90, level: 0 | 2 = 2): Face[] {
  const { isFine, colors } = LEVELS[level];
  const m = new Mesh(false, isFine);
  compostBin(colors, m, ring, height, colors.wood);
  const geometry = m.geometry();
  const [position, color] = [geometry.getAttribute('position'), geometry.getAttribute('color')];
  return Array.from({ length: position.count / 3 }, (_, i) => ({
    corners: [0, 1, 2].map((k) => [position.getX(i * 3 + k), position.getY(i * 3 + k), position.getZ(i * 3 + k)]) as Face['corners'],
    light: color.getX(i * 3) + color.getY(i * 3) + color.getZ(i * 3),
  }));
}
/** What an upright line of sight through a side, `x` along it, meets first at height `z`. */
function seenFrom(faces: Face[], x: number, z: number): Face | undefined {
  const hits = faces.flatMap((face) => {
    const [a, b, c] = face.corners;
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / area;
    const v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / area;
    if (!Number.isFinite(u) || u < 0 || v < 0 || u + v > 1) return [];
    return [{ face, y: a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]) }];
  });
  return hits.sort((p, q) => p.y - q.y)[0]?.face;
}

describe('a compost bin', () => {
  it.each([0, 2] as const)('shows light slats with dark compost between them on level %i', (level) => {
    const faces = facesOf(box(0, 0, 90, 90), 90, level);
    const looks = Array.from({ length: 110 }, (_, i) => seenFrom(faces, 45, 1.2 + i * 0.5)?.light ?? 0);
    const isWood = looks.map((light) => light > 0.55);
    const changes = isWood.filter((is, i) => i && is !== isWood[i - 1]).length;
    expect(changes).toBeGreaterThanOrEqual(7); // four slats and more, and the gaps between them
    expect(Math.max(...looks.filter((_, i) => !isWood[i]))).toBeLessThan(0.25);
  });

  it('keeps to its place and height', () => {
    for (const [ring, height] of [[box(10, 20, 90, 80), 90], [box(0, 0, 300, 120), 140], [box(0, 0, 40, 40), 8]] as const) {
      const all = facesOf([...ring], height).flatMap((face) => face.corners);
      const range = (axis: 0 | 1 | 2) => [Math.min(...all.map((p) => p[axis])), Math.max(...all.map((p) => p[axis]))] as const;
      const [[x0, x1], [y0, y1], [z0, z1]] = [range(0), range(1), range(2)];
      expect(x0).toBeGreaterThan(Math.min(...ring.map((p) => p.x)) - 0.1);
      expect(x1).toBeLessThan(Math.max(...ring.map((p) => p.x)) + 0.1);
      expect(y0).toBeGreaterThan(Math.min(...ring.map((p) => p.y)) - 0.1);
      expect(y1).toBeLessThan(Math.max(...ring.map((p) => p.y)) + 0.1);
      expect(z0).toBeGreaterThanOrEqual(-0.01);
      expect(z1).toBeCloseTo(height, 0);
    }
  });

  it('has the grain along every board, lying or upright', () => {
    const round = Array.from({ length: 28 }, (_, i) => ({ x: 50 * Math.cos((i / 14) * Math.PI), y: 50 * Math.sin((i / 14) * Math.PI) }));
    for (const ring of [box(0, 0, 90, 90), round]) {
      const m = new Mesh(false, true);
      compostBin(LEVELS[2].colors, m, ring, 90, LEVELS[2].colors.wood);
      const geometry = m.geometry();
      const [position, surface] = [geometry.getAttribute('position'), geometry.getAttribute('surface')];
      let seen = 0;
      for (let i = 0; i < position.count; i += 3) {
        if (Math.round(surface.getZ(i)) !== numberOf({ kind: 'timber' })) continue;
        const range = (of: (k: number) => number) => Math.max(of(i), of(i + 1), of(i + 2)) - Math.min(of(i), of(i + 1), of(i + 2));
        const isLong = Math.max(range((k) => position.getZ(k)), Math.hypot(range((k) => position.getX(k)), range((k) => position.getY(k)))) > 60;
        if (!isLong) continue;
        seen += 1;
        expect(range((k) => surface.getX(k))).toBeGreaterThan(3 * range((k) => surface.getY(k)));
      }
      expect(seen).toBeGreaterThan(50);
    }
  });

  it('is the same every time, and no two are alike', () => {
    const [one, again, other] = [facesOf(box(0, 0, 90, 90)), facesOf(box(0, 0, 90, 90)), facesOf(box(100, 0, 90, 90))];
    expect(again).toEqual(one);
    expect(other.map((face) => face.light)).not.toEqual(one.map((face) => face.light));
  });

  it('is no burden, however large, and copes with any outline', () => {
    const round = Array.from({ length: 28 }, (_, i) => ({ x: 50 * Math.cos((i / 14) * Math.PI), y: 50 * Math.sin((i / 14) * Math.PI) }));
    const angled = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 80 }, { x: 80, y: 80 }, { x: 80, y: 200 }, { x: 0, y: 200 }];
    for (const ring of [box(0, 0, 90, 90), box(0, 0, 1000, 400), round, angled, angled.toReversed()]) {
      const faces = facesOf(ring);
      expect(faces.length).toBeGreaterThan(100);
      expect(faces.length).toBeLessThan(4000);
      expect(faces.flatMap((face) => face.corners.flat()).every(Number.isFinite)).toBe(true);
    }
    expect(facesOf([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }])).toEqual([]);
  });
});
