/**
 * Puts one model together from three.js shapes and a few of our own (leaves, petals), all
 * coloured per corner, so a whole plant is one geometry. Z points up, as on the plan.
 */
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  OctahedronGeometry,
  Quaternion,
  ShapeUtils,
  Vector2,
  Vector3,
} from 'three';
import type { Point } from '../core/geometry';

export type Vec = readonly [number, number, number];

export const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const shade = (color: Color, k: number): Color => color.clone().multiplyScalar(k);
export const mix = (a: Color, b: Color, t: number): Color => a.clone().lerp(b, t);

/** The corners of a three.js shape, three per face; made once and copied from then on. */
const corners = (geometry: BufferGeometry): Vector3[] => {
  const position = (geometry.index ? geometry.toNonIndexed() : geometry).getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
};
const BEAD = corners(new OctahedronGeometry(1));
const COARSE = corners(new IcosahedronGeometry(1, 0));
const FINE = corners(new IcosahedronGeometry(1, 1));
const UP = new Vector3(0, 1, 0); // the axis of three.js's cylinders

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

export class Mesh {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];

  get triangles(): number {
    return this.positions.length / 9;
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    return geometry; // no normals: the material is flat shaded
  }

  /** Its widest reach from the middle and its top. */
  size(): { reach: number; top: number } {
    const at = (i: number) => this.positions[i] ?? 0;
    let [reach, top] = [0, 0];
    for (let i = 0; i < this.positions.length; i += 3) {
      reach = Math.max(reach, Math.hypot(at(i), at(i + 1)));
      top = Math.max(top, at(i + 2));
    }
    return { reach, top };
  }

  stretch(wide: number, high: number): void {
    this.positions.forEach((value, i) => (this.positions[i] = value * (i % 3 === 2 ? high : wide)));
  }

  tri(a: Vec, b: Vec, c: Vec, color: Color): void {
    this.positions.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i += 1) this.colors.push(color.r, color.g, color.b);
  }

  quad(a: Vec, b: Vec, c: Vec, d: Vec, color: Color): void {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  private solid(shape: Vector3[], place: (p: Vector3) => Vec, color: Color, isShaded = true): void {
    for (let i = 0; i < shape.length; i += 3) {
      const [a, b, c] = [shape[i], shape[i + 1], shape[i + 2]];
      if (!a || !b || !c) continue;
      // Lighter towards the top, so a crown has depth without any texture.
      const light = isShaded ? 0.94 + 0.09 * (a.z + b.z + c.z) : 1;
      this.tri(place(a), place(b), place(c), shade(color, light));
    }
  }

  /** An egg around `at`; `lumps` makes it leafy. */
  ball(at: Vec, rx: number, rz: number, color: Color, o: { fine?: boolean; lumps?: number; seed?: number } = {}): void {
    const { fine = false, lumps = 0, seed = 0 } = o;
    this.solid(
      fine ? FINE : COARSE,
      ({ x, y, z }) => {
        const k = 1 + lumps * Math.sin(x * 5 + seed) * Math.cos(y * 6 + seed * 2.3 + z * 3);
        return [at[0] + x * rx * k, at[1] + y * rx * k, at[2] + z * rz * k];
      },
      color,
    );
  }

  /** Eight faces, for berries and buds. */
  bead(at: Vec, r: number, color: Color, rz = r): void {
    this.solid(BEAD, ({ x, y, z }) => [at[0] + x * r, at[1] + y * r, at[2] + z * rz], color);
  }

  /** A round bar from `a` to `b`; with `rb` 0 it is a spike. */
  limb(a: Vec, b: Vec, ra: number, rb: number, color: Color, sides = 5): void {
    const [from, to] = [new Vector3(...a), new Vector3(...b)];
    const axis = to.clone().sub(from);
    const length = axis.length();
    const turn = new Quaternion().setFromUnitVectors(UP, axis.normalize());
    const shape = rb
      ? new CylinderGeometry(rb, ra, length, sides, 1, true)
      : new ConeGeometry(ra, length, sides, 1, true);
    const middle = from.add(to).multiplyScalar(0.5);
    this.solid(corners(shape), (p) => p.applyQuaternion(turn).add(middle).toArray(), color, false);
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
    for (let i = 0; i < n; i += 1) {
      this.tri(rim(i), rim(i + 1), top, i % 2 ? shade(color, 0.92) : color);
    }
  }

  /** A leaf that leaves `at` towards `turn` (radians) and bends under its own weight. */
  leaf(at: Vec, turn: number, o: LeafShape): void {
    const { length, width, rise, sag, color, fold = 0.25, widest = 0.5, steps = 3 } = o;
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
    for (let i = 0; i < steps; i += 1) {
      const [t, s] = [i / steps, (i + 1) / steps];
      for (const k of [-1, 1]) {
        const tint = shade(color, (k > 0 ? 1 : 0.9) * (0.92 + 0.12 * t));
        if (i === 0) this.tri(spine(0), edge(s, k), spine(s), tint);
        else if (i === steps - 1) this.tri(spine(t), edge(t, k), spine(1), tint);
        else this.quad(spine(t), edge(t, k), edge(s, k), spine(s), tint);
      }
    }
  }

  /** A round plate that looks towards `facing`; with `teeth` its rim is petals. */
  plate(at: Vec, r: number, color: Color, o: { sides?: number; teeth?: number; cup?: number; facing?: Vec } = {}): void {
    const { sides = 8, teeth = 0, cup = 0, facing = [0, 0, 1] } = o;
    const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...facing).normalize());
    const n = teeth ? sides * 2 : sides;
    const rim = (i: number): Vec => {
      const t = (i / n) * 2 * Math.PI;
      const k = teeth && i % 2 ? r * (1 - teeth) : r;
      return add(at, new Vector3(k * Math.cos(t), k * Math.sin(t), cup * k).applyQuaternion(turn).toArray());
    };
    for (let i = 0; i < n; i += 1) this.tri(rim(i), rim(i + 1), at, i % 2 ? shade(color, 0.94) : color);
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

  /** A band of constant width along a line. */
  band(points: Point[], width: number, z0: number, z1: number, side: Color, top: Color = side): void {
    points.slice(1).forEach((b, i) => {
      const a = points[i] ?? b;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 0.5) return;
      const [nx, ny] = [((a.y - b.y) / length) * (width / 2), ((b.x - a.x) / length) * (width / 2)];
      const corner = (p: Point, k: number) => ({ x: p.x + nx * k, y: p.y + ny * k });
      this.prism([corner(a, 1), corner(a, -1), corner(b, -1), corner(b, 1)], z0, z1, side, top);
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
