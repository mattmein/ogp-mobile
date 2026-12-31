/**
 * Puts one model together from three.js shapes and a few of our own (leaves, petals), all
 * coloured per corner, so a whole plant is one geometry. Z points up, as on the plan.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  IcosahedronGeometry,
  OctahedronGeometry,
  Quaternion,
  ShapeUtils,
  Vector2,
  Vector3,
} from 'three';
import type { Point } from '../core/geometry';
import { BARE, numberOf, type Surface } from './surfaces';

export type Vec = readonly [number, number, number];

export const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const shade = (color: Color, k: number): Color => color.clone().multiplyScalar(k);
export const mix = (a: Color, b: Color, t: number): Color => a.clone().lerp(b, t);

/** The corners of a three.js shape, three per face; made once and copied from then on. */
const cornersOf = (geometry: BufferGeometry): Vector3[] => {
  const position = (geometry.index ? geometry.toNonIndexed() : geometry).getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
};
const BEAD = cornersOf(new OctahedronGeometry(1));
const COARSE = cornersOf(new IcosahedronGeometry(1, 0));
const FINE = cornersOf(new IcosahedronGeometry(1, 1));
const FINEST = cornersOf(new IcosahedronGeometry(1, 2));

export interface LeafShape {
  length: number;
  width: number;
  /** Rises at `rise` and falls by `sag`, both as shares of its length. */
  rise: number;
  sag: number;
  color: Color;
  /** Folded along its middle like a gutter. */
  fold?: number;
  /** Where it is widest: 0 at its foot, 1 at its tip. */
  widest?: number;
  steps?: number;
}

const UPWARD: Vec = [0, 0, 1];
export const unit = ([x, y, z]: Vec): Vec => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const FIRST = 300; // corners there is room for at first
const twice = <A extends Float32Array | Uint16Array | Int8Array>(old: A): A => {
  const next = new (old.constructor as new (length: number) => A)(old.length * 2);
  next.set(old);
  return next;
};

/**
 * `isFine` is for the cinema view: more corners, and normals that make a shape look round.
 * Colours and normals are packed, for a garden may have a million corners; they take whole
 * words of four bytes, or the graphics card would have to repack them. `hasSurfaces` is for the
 * ground and the buildings of the cinema view: each corner also knows what it is made of.
 */
export class Mesh {
  private corners = 0;
  private positions = new Float32Array(FIRST * 3);
  private colors = new Uint16Array(FIRST * 4);
  private normals: Int8Array | null;
  /** Along the rows of a pattern and across them, in cm, and its number. */
  private places: Float32Array | null;
  private surface: Surface = BARE;

  constructor(readonly isFine = false, hasSurfaces = false) {
    this.normals = isFine ? new Int8Array(FIRST * 4) : null;
    this.places = hasSurfaces ? new Float32Array(FIRST * 3) : null;
  }

  /** Everything drawn meanwhile is made of this. */
  paint(surface: Surface, draw: () => void): void {
    const before = this.surface;
    this.surface = surface;
    draw();
    this.surface = before;
  }

  get triangles(): number {
    return this.corners / 3;
  }

  geometry(): BufferGeometry {
    const n = this.corners;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.positions.slice(0, n * 3), 3));
    geometry.setAttribute('color', new BufferAttribute(this.colors.slice(0, n * 4), 4, true));
    if (this.normals) geometry.setAttribute('normal', new BufferAttribute(this.normals.slice(0, n * 4), 4, true));
    if (this.places) geometry.setAttribute('surface', new BufferAttribute(this.places.slice(0, n * 3), 3));
    return geometry; // without normals the material is flat shaded
  }

  /** Its widest reach from the middle and its top. */
  size(): { reach: number; top: number } {
    const at = (i: number) => this.positions[i] ?? 0;
    let [reach, top] = [0, 0];
    for (let i = 0; i < this.corners * 3; i += 3) {
      reach = Math.max(reach, at(i) ** 2 + at(i + 1) ** 2);
      top = Math.max(top, at(i + 2));
    }
    return { reach: Math.sqrt(reach), top };
  }

  stretch(wide: number, high: number): void {
    for (let i = 0; i < this.corners * 3; i += 1) this.positions[i] = (this.positions[i] ?? 0) * (i % 3 === 2 ? high : wide);
  }

  private corner(p: Vec, n: Vec, color: Color, light: number): void {
    if (this.corners * 4 >= this.colors.length) {
      this.positions = twice(this.positions);
      this.colors = twice(this.colors);
      this.normals &&= twice(this.normals);
      this.places &&= twice(this.places);
    }
    const i = this.corners * 4;
    const { positions, colors, normals } = this;
    positions[i - this.corners] = p[0];
    positions[i - this.corners + 1] = p[1];
    positions[i - this.corners + 2] = p[2];
    colors[i] = Math.min(65535, color.r * light * 65535);
    colors[i + 1] = Math.min(65535, color.g * light * 65535);
    colors[i + 2] = Math.min(65535, color.b * light * 65535);
    colors[i + 3] = 65535;
    if (normals) {
      normals[i] = n[0] * 127;
      normals[i + 1] = n[1] * 127;
      normals[i + 2] = n[2] * 127;
    }
    this.corners += 1;
  }

  /** Where the next three corners lie on their surface: rows run level, on flat ground as told. */
  private lay(a: Vec, b: Vec, c: Vec): void {
    if (!this.places) return;
    const { turn = 0, isUpright, from = [0, 0, 0] } = this.surface;
    let n = unit(cross(add(b, a, -1), add(c, a, -1)));
    if (n[2] < 0) n = [-n[0], -n[1], -n[2]];
    const slope = Math.hypot(n[0], n[1]);
    const along: Vec = slope < 0.02 ? [Math.cos(turn), Math.sin(turn), 0] : [-n[1] / slope, n[0] / slope, 0];
    const across = cross(n, along);
    const kind = numberOf(this.surface);
    [a, b, c].forEach((p, i) => {
      const at = add(p, from, -1);
      const [u, v] = [along, across].map((axis) => at[0] * axis[0] + at[1] * axis[1] + at[2] * axis[2]) as [number, number];
      this.places?.set(isUpright ? [v, u, kind] : [u, v, kind], (this.corners - 3 + i) * 3);
    });
  }

  /** A triangle; `normals` is one for all corners or one for each. */
  tri(a: Vec, b: Vec, c: Vec, color: Color, normals?: Vec | readonly [Vec, Vec, Vec], light = 1): void {
    let n = normals;
    if (this.isFine && !n) {
      // Leaves and petals are seen from both sides; the light comes from above.
      const face = unit(cross(add(b, a, -1), add(c, a, -1)));
      n = face[2] < 0 ? [-face[0], -face[1], -face[2]] : face;
    }
    const at = (i: 0 | 1 | 2): Vec => (!n ? UPWARD : typeof n[i] === 'number' ? (n as Vec) : (n[i] as Vec));
    this.corner(a, at(0), color, light);
    this.corner(b, at(1), color, light);
    this.corner(c, at(2), color, light);
    this.lay(a, b, c);
  }

  quad(a: Vec, b: Vec, c: Vec, d: Vec, color: Color, normals?: readonly [Vec, Vec, Vec, Vec]): void {
    this.tri(a, b, c, color, normals && [normals[0], normals[1], normals[2]]);
    this.tri(a, c, d, color, normals && [normals[0], normals[2], normals[3]]);
  }

  /** A single small leaf, folded along its middle, that looks towards `normal`. */
  card(at: Vec, towards: Vec, normal: Vec, length: number, width: number, color: Color, light = 1): void {
    const d = unit(towards);
    const across = cross(d, normal);
    const side = Math.hypot(...across) < 0.05 ? ([1, 0, 0] as const) : unit(across);
    const middle = add(add(at, d, length * 0.45), normal, length * 0.1);
    const tip = add(at, d, length);
    this.tri(at, add(middle, side, width / 2), tip, color, normal, light);
    this.tri(at, tip, add(middle, side, -width / 2), color, normal, light * 0.86);
  }

  private solid(shape: Vector3[], place: (p: Vector3) => Vec, color: Color, normal: (p: Vector3) => Vec): void {
    for (let i = 0; i < shape.length; i += 3) {
      const [a, b, c] = [shape[i], shape[i + 1], shape[i + 2]];
      if (!a || !b || !c) continue;
      // Lighter towards the top, so a crown has depth without any texture.
      const light = 0.94 + 0.09 * (a.z + b.z + c.z);
      this.tri(place(a), place(b), place(c), color, this.isFine ? [normal(a), normal(b), normal(c)] : undefined, light);
    }
  }

  /** An egg around `at`; `lumps` makes it leafy. */
  ball(at: Vec, rx: number, rz: number, color: Color, o: { fine?: boolean; lumps?: number; seed?: number } = {}): void {
    const { fine = false, lumps = 0, seed = 0 } = o;
    this.solid(
      this.isFine ? (fine ? FINEST : FINE) : fine ? FINE : COARSE,
      ({ x, y, z }) => {
        const k = 1 + lumps * Math.sin(x * 5 + seed) * Math.cos(y * 6 + seed * 2.3 + z * 3);
        return [at[0] + x * rx * k, at[1] + y * rx * k, at[2] + z * rz * k];
      },
      color,
      ({ x, y, z }) => unit([x / rx, y / rx, z / rz]),
    );
  }

  /** Eight faces, for berries and buds. */
  bead(at: Vec, r: number, color: Color, rz = r): void {
    const place = ({ x, y, z }: Vector3): Vec => [at[0] + x * r, at[1] + y * r, at[2] + z * rz];
    this.solid(this.isFine ? COARSE : BEAD, place, color, ({ x, y, z }) => unit([x / r, y / r, z / rz]));
  }

  /** A round bar from `a` to `b`; with `rb` 0 it is a spike. */
  limb(a: Vec, b: Vec, ra: number, rb: number, color: Color, sides = 5): void {
    const n = this.isFine ? Math.min(10, sides * 2) : sides;
    const axis = unit(add(b, a, -1));
    const u = unit(cross(axis, Math.abs(axis[2]) < 0.9 ? UPWARD : [1, 0, 0]));
    const v = cross(axis, u);
    const out = Array.from({ length: n + 1 }, (_, i): Vec => {
      const t = ((i % n) / n) * 2 * Math.PI;
      return add([u[0] * Math.cos(t), u[1] * Math.cos(t), u[2] * Math.cos(t)], v, Math.sin(t));
    });
    out.slice(1).forEach((next, i) => {
      const own = out[i] ?? next;
      const [p, q] = [add(a, own, ra), add(a, next, ra)];
      if (rb) this.quad(p, q, add(b, next, rb), add(b, own, rb), color, this.isFine ? [own, next, next, own] : undefined);
      else this.tri(p, q, b, color, this.isFine ? [own, next, own] : undefined);
    });
  }

  /** A skirt hanging from a point: one tier of a spruce, or a flower's rim. */
  skirt(top: Vec, r: number, drop: number, color: Color, sides = 8, teeth = 0, turn = 0): void {
    const n = teeth ? sides * 2 : sides;
    const rim = (i: number): Vec => {
      const t = turn + (i / n) * 2 * Math.PI;
      const isOut = !teeth || i % 2 === 0;
      const k = isOut ? r : r * (1 - teeth);
      return add(top, [k * Math.cos(t), k * Math.sin(t), -drop * (isOut ? 1 : 0.84)]);
    };
    for (let i = 0; i < n; i += 1) this.tri(rim(i), rim(i + 1), top, color, undefined, i % 2 ? 0.92 : 1);
  }

  /** A leaf that leaves `at` towards `turn` (radians) and bends under its own weight. */
  leaf(at: Vec, turn: number, o: LeafShape): void {
    const { length, width, rise, sag, color, fold = 0.25, widest = 0.5 } = o;
    const steps = (o.steps ?? 3) * (this.isFine ? 2 : 1);
    const out: Vec = [Math.cos(turn), Math.sin(turn), 0];
    const side: Vec = [-out[1], out[0], 0];
    const flat = Math.sqrt(Math.max(0.05, 1 - Math.min(rise, 1) ** 2));
    const spine = (t: number): Vec =>
      add(add(at, out, length * flat * t), [0, 0, 1], length * (rise * t - sag * t * t));
    const half = (t: number) => {
      const s = t < widest ? t / widest : (1 - t) / (1 - widest);
      return (width / 2) * Math.sin((Math.min(1, s) * Math.PI) / 2) ** 0.8;
    };
    const edge = (t: number, k: number): Vec =>
      add(add(spine(t), side, k * half(t)), [0, 0, 1], fold * half(t));
    /** Square to the leaf at its spine (`k` 0) and, tilted by the fold, on either side. */
    const normal = (t: number, k: number): Vec => {
      const slope = (rise - 2 * sag * t) / flat;
      const tilt = -k * fold * 0.7;
      return unit([-slope * out[0] + tilt * side[0], -slope * out[1] + tilt * side[1], 1]);
    };
    for (let i = 0; i < steps; i += 1) {
      const [t, s] = [i / steps, (i + 1) / steps];
      for (const k of [-1, 1]) {
        const tint = shade(color, (k > 0 ? 1 : 0.9) * (0.92 + 0.12 * t));
        const [a, b, c, d] = [normal(t, k * 0.4), normal(t, k), normal(s, k), normal(s, k * 0.4)];
        if (i === 0) this.tri(spine(0), edge(s, k), spine(s), tint, this.isFine ? [a, c, d] : undefined);
        else if (i === steps - 1) this.tri(spine(t), edge(t, k), spine(1), tint, this.isFine ? [a, b, d] : undefined);
        else this.quad(spine(t), edge(t, k), edge(s, k), spine(s), tint, this.isFine ? [a, b, c, d] : undefined);
      }
    }
  }

  /** A round plate that looks towards `facing`; with `teeth` its rim is petals. */
  plate(at: Vec, r: number, color: Color, o: { sides?: number; teeth?: number; cup?: number; facing?: Vec } = {}): void {
    const { sides = 8, teeth = 0, cup = 0, facing = UPWARD } = o;
    const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...facing).normalize());
    /** A point of the plate: `t` around it, `k` its share of the radius. */
    const point = (t: number, k: number): Vec =>
      add(at, new Vector3(r * k * Math.cos(t), r * k * Math.sin(t), cup * r * k).applyQuaternion(turn).toArray());
    if (this.isFine && teeth >= 0.3) {
      // Single petals, round at their ends and a little apart.
      const n = unit(facing);
      const wide = Math.PI / sides;
      for (let i = 0; i < sides; i += 1) {
        const t = (i / sides) * 2 * Math.PI;
        const [left, right] = [point(t - wide * 0.86, 0.66), point(t + wide * 0.86, 0.66)];
        const [a, b] = [point(t - wide * 0.4, 1), point(t + wide * 0.4, 1)];
        this.tri(at, left, right, color, n, 0.9);
        this.quad(left, a, b, right, color, [n, n, n, n]);
      }
      return;
    }
    const n = teeth ? sides * 2 : this.isFine ? sides * 2 : sides;
    const rim = (i: number) => point((i / n) * 2 * Math.PI, teeth && i % 2 ? 1 - teeth : 1);
    for (let i = 0; i < n; i += 1) this.tri(rim(i), rim(i + 1), at, color, undefined, i % 2 && !(this.isFine && !teeth) ? 0.94 : 1);
  }

  /** A flat outline pulled up from `z0` to `z1`. */
  prism(points: Point[], z0: number, z1: number, side: Color, top: Color = side): void {
    this.cap(points, () => z1, top);
    if (z1 - z0 < 0.5) return;
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length] ?? a;
      this.quad([a.x, a.y, z0], [b.x, b.y, z0], [b.x, b.y, z1], [a.x, a.y, z1], side);
    });
  }

  /** The area inside an outline, each corner as high as `height` says. */
  cap(points: Point[], height: (p: Point) => number, color: Color): void {
    const ring = points.map((p) => new Vector2(p.x, p.y));
    if (ring.length < 3) return;
    const lift = (i: number | undefined): Vec => {
      const p = ring[i ?? 0] ?? new Vector2();
      return [p.x, p.y, height(p)];
    };
    for (const [a, b, c] of ShapeUtils.triangulateShape(ring, [])) this.tri(lift(a), lift(b), lift(c), color);
  }

  /** A band of constant width along a line; a closed one ends where it began. */
  band(points: Point[], width: number, z0: number, z1: number, side: Color, top: Color = side): void {
    const line = points.filter((p, i) => i === 0 || Math.hypot(p.x - (points[i - 1]?.x ?? 0), p.y - (points[i - 1]?.y ?? 0)) >= 0.5);
    const last = line.length - 1;
    const [start, end] = [line[0], line[last]];
    if (!start || !end || last < 1) return;
    const isClosed = last > 2 && Math.hypot(start.x - end.x, start.y - end.y) < 0.5;
    /** Square to the piece that starts at point `i`. */
    const square = (i: number): Point | null => {
      const [a, b] = isClosed ? [line[(i + last) % last], line[((i + last) % last) + 1]] : [line[i], line[i + 1]];
      if (!a || !b) return null;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (a.y - b.y) / length, y: (b.x - a.x) / length };
    };
    // At a bend both pieces share their corners, or there would be a gap on its outside.
    const joints = line.map((p, i) => {
      const [before, after] = [square(i - 1), square(i)];
      const [m, n] = [before ?? after, after ?? before];
      if (!m || !n) return [p, p] as const;
      const reach = width / 2 / Math.max(0.35, (1 + m.x * n.x + m.y * n.y) / 2) / 2;
      const [x, y] = [(m.x + n.x) * reach, (m.y + n.y) * reach];
      return [{ x: p.x + x, y: p.y + y }, { x: p.x - x, y: p.y - y }] as const;
    });
    joints.slice(1).forEach(([left, right], i) => {
      const [l, r] = joints[i] ?? [left, right];
      // The rows of a pattern follow the line.
      const turn = Math.atan2(right.y - r.y, right.x - r.x);
      this.paint({ ...this.surface, turn, from: [r.x, r.y, 0] }, () => this.cap([l, r, right, left], () => z1, top));
      if (z1 - z0 < 0.5) return;
      const wall = (a: Point, b: Point) => this.quad([a.x, a.y, z0], [b.x, b.y, z0], [b.x, b.y, z1], [a.x, a.y, z1], side);
      wall(left, l);
      wall(r, right);
      if (!isClosed && i === 0) wall(l, r);
      if (!isClosed && i === last - 1) wall(right, left);
    });
  }
}

/** The part of an outline where `side` is not negative; `side` must be linear. */
export function clip(points: Point[], side: (p: Point) => number): Point[] {
  return points.flatMap((b, i) => {
    const a = points[(i + points.length - 1) % points.length] ?? b;
    const [da, db] = [side(a), side(b)];
    const t = da / (da - db);
    const crossing = da >= 0 !== db >= 0 ? [{ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }] : [];
    return db >= 0 ? [...crossing, b] : crossing;
  });
}
