/**
 * A compost bin: slats with gaps between them, nailed to posts, and dark compost inside. The desktop
 * builds one in the same way (core/scene3d/builders/utility.py); the weathered wood and the heap are ours.
 */
import { Color } from 'three';
import { boundsOf, type Point } from '../core/geometry';
import { add, clip, type Mesh, mix, shade, type Vec } from './mesh';
import { random } from './plants';
import { ccw, isConvex } from './roofs';
import type { Palette } from './style';

const POST = 7; // cm, its width
const SLAT = 2.4; // cm, its thickness
const HIGH = 9.5; // cm, the height of a slat, and the gap below it
const GAP = 2.8;
/** More rows than this would not be seen as slats from anywhere. */
const MOST_ROWS = 24;
/** A slat longer than this would sag, so another post holds it. */
const SPAN = 130; // cm
/** The clods on the heap: how wide they are at least, and how many there may be. */
const CLOD = 6; // cm
const MOST_CLODS = 400;

/** What sun and rain make of any wood. */
const GREY = new Color('#a09a90');

type Rand = () => number;
const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** An outline drawn in by so many centimetres; its corners must turn left. */
function inset(ring: Point[], by: number): Point[] {
  const sides = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (a.y - b.y) / length, y: (b.x - a.x) / length };
  });
  return ring.map((p, i) => {
    const n = sides[i] ?? { x: 0, y: 0 };
    const m = sides[(i + ring.length - 1) % ring.length] ?? n;
    const k = by / Math.max(0.3, 1 + m.x * n.x + m.y * n.y);
    return { x: p.x + (m.x + n.x) * k, y: p.y + (m.y + n.y) * k };
  });
}

/** A board from `a` to `b`, the middles of its lower edge; its grain runs the longer way. */
function board(m: Mesh, a: Vec, b: Vec, high: number, thick: number, color: Color, rand: Rand): void {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const out: Vec = [((b[1] - a[1]) / length) * (thick / 2), ((a[0] - b[0]) / length) * (thick / 2), 0];
  const up: Vec = [0, 0, high];
  const [a0, b0, a1, b1] = [add(a, out), add(b, out), add(a, out, -1), add(b, out, -1)];
  const [c0, d0, c1, d1] = [add(a0, up), add(b0, up), add(a1, up), add(b1, up)];
  // Every board is cut from another place of the tree.
  const from: Vec = [a[0] - 40 - 400 * rand(), a[1] - 40 - 400 * rand(), a[2] - 100 * Math.floor(20 * rand())];
  m.paint({ kind: 'timber', turn: Math.atan2(b[1] - a[1], b[0] - a[0]), isUpright: high > length, from }, () => {
    m.quad(a0, b0, d0, c0, color);
    m.quad(b1, a1, c1, d1, color);
    m.quad(c0, d0, d1, c1, color);
  });
  const end = shade(color, 0.8);
  m.quad(a1, a0, c0, c1, end);
  m.quad(b0, b1, d1, d0, end);
}

/** The heap: higher in the middle, with clods and crumbs of which no two are alike. */
function heap(m: Mesh, ring: Point[], edge: number, middle: number, color: Color, rand: Rand): void {
  const sides = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return (p: Point) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
  });
  const crumb = () => shade(color, 0.7 + 0.6 * rand() ** 1.5);
  m.paint({ kind: 'compost' }, () => {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length] ?? a;
      m.quad([a.x, a.y, 0], [b.x, b.y, 0], [b.x, b.y, edge], [a.x, a.y, edge], shade(color, 0.7));
    });
    if (!isConvex(ring)) return m.cap(ring, () => edge, color);
    const { minX, minY, maxX, maxY } = boundsOf([{ kind: 'polygon', points: ring }]);
    const [width, depth] = [maxX - minX, maxY - minY];
    const clod = Math.max(CLOD, Math.sqrt((width * depth) / MOST_CLODS));
    const [cols, rows] = [Math.ceil(width / clod), Math.ceil(depth / clod)];
    const within = Math.min(width, depth) / 2;
    const wave = 6 * rand();
    const spots = Array.from({ length: (cols + 1) * (rows + 1) }, (_, i): Vec => {
      const [col, row] = [i % (cols + 1), Math.floor(i / (cols + 1))];
      const jitter = (n: number, last: number) => (n && n < last ? 0.7 * (rand() - 0.5) : 0);
      const p = { x: minX + ((col + jitter(col, cols)) / cols) * width, y: minY + ((row + jitter(row, rows)) / rows) * depth };
      const inward = Math.min(1, Math.max(0, Math.min(...sides.map((side) => side(p)))) / within);
      const lumps = 0.12 * Math.sin(p.x / 9 + wave) * Math.cos(p.y / 11 + wave) + 0.2 * (rand() - 0.5);
      return [p.x, p.y, edge + (middle - edge) * (Math.sin((inward * Math.PI) / 2) + lumps)];
    });
    /** One face, cut off where the heap ends. */
    const face = (a: Vec, b: Vec, c: Vec) => {
      const flat = [a, b, c].map(([x, y]) => ({ x, y }));
      const inside = sides.reduce((points, side) => clip(points, side), flat);
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      const height = ({ x, y }: Point) => {
        const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area;
        const v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
        return a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
      };
      m.cap(inside, height, crumb());
    };
    for (let i = 0; i < cols * rows; i += 1) {
      const at = Math.floor(i / cols) * (cols + 1) + (i % cols);
      const [a, b, d, c] = [spots[at], spots[at + 1], spots[at + cols + 1], spots[at + cols + 2]];
      if (!a || !b || !c || !d) continue;
      face(a, b, i % 2 ? c : d);
      if (i % 2) face(a, c, d);
      else face(b, c, d);
    }
  });
}

/** `height` is that of the posts; `wood` is the colour of new wood. */
export function compostBin(c: Palette, m: Mesh, outline: Point[], height: number, wood: Color): void {
  const ring = ccw(outline);
  if (ring.length < 3) return;
  const [first = { x: 0, y: 0 }] = ring;
  const rand = random(Math.round(first.x * 7 + first.y * 13));
  const weathered = (): Color => shade(mix(wood, GREY, 0.3 + 0.45 * rand()), 0.78 + 0.28 * rand());
  // A round one has upright boards all around it, and needs no posts.
  const isRound = ring.length > 8;
  const lines = inset(ring, SLAT / 2);
  const rows = Math.min(MOST_ROWS, Math.max(1, Math.round((height - 3) / (HIGH + GAP))));
  const step = (height - 3) / rows;
  const posts = inset(ring, SLAT + POST / 2);

  lines.forEach((a, i) => {
    const b = lines[(i + 1) % lines.length] ?? a;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1) return;
    if (isRound) {
      const [p, q] = [between(a, b, 0.05), between(a, b, 0.95)];
      board(m, [p.x, p.y, 0], [q.x, q.y, 0], height - 3 * rand(), SLAT, weathered(), rand);
      return;
    }
    // At a corner the slats of one side cover the ends of those of the other.
    const cut = (i % 2 ? SLAT / 2 + 0.2 : -SLAT / 2) / length;
    for (let row = 0; row < rows; row += 1) {
      const low = 1 + row * step;
      const at = (t: number): Vec => {
        const p = between(a, b, t);
        return [p.x, p.y, low + 0.9 * (rand() - 0.5)];
      };
      const short = 1.2 * rand();
      board(m, at(cut + short / length), at(1 - cut), step - GAP, SLAT, weathered(), rand);
    }
    const [from, to] = [posts[i] ?? a, posts[(i + 1) % posts.length] ?? b];
    const spans = Math.max(1, Math.ceil(length / SPAN));
    const half = POST / 2 / length;
    for (let k = 0; k < spans; k += 1) {
      const p = between(from, to, k / spans);
      const [u, v] = [(b.x - a.x) * half, (b.y - a.y) * half];
      board(m, [p.x - u, p.y - v, 0], [p.x + u, p.y + v, 0], height, POST, shade(weathered(), 0.86), rand);
    }
  });
  heap(m, inset(ring, SLAT + 0.6), height * 0.66, height * 0.86, c.compost, rand);
}
