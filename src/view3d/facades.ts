/**
 * Doors and windows. The plan holds none, so the desktop places them by rules of its own
 * (`core/scene3d/builders/facade.py`, its ADR-065), and so does this: a guess that looks like a
 * house, not a claim about the real one. The tests compare with what the desktop builds.
 */
import type { Color } from 'three';
import type { Drawable, Point } from '../core/geometry';
import { type Mesh, shade } from './mesh';
import { ccw, type Roof } from './roofs';
import type { Palette } from './style';
import { GLASS } from './surfaces';

interface Sizes {
  door: readonly [width: number, height: number];
  window: readonly [width: number, height: number];
  /** From the ground to the foot of a window. */
  sill: number;
  /** One window for so much wall, none on a shorter wall than `least`. */
  spacing: number;
  least: number;
  /** Kept clear at both ends of a wall. */
  margin: number;
  /** How much higher a second row is. */
  upper?: number;
  most?: number;
}
const SIZES: Record<string, Sizes> = {
  HOUSE: { door: [100, 205], window: [110, 120], sill: 85, spacing: 260, least: 180, margin: 60, upper: 280 },
  GARAGE_SHED: { door: [250, 210], window: [80, 60], sill: 130, spacing: 350, least: 250, margin: 40 },
  TOOL_SHED: { door: [90, 190], window: [60, 50], sill: 110, spacing: 400, least: 150, margin: 25, most: 1 },
};
/** A house with a flat roof gets large panes in dark frames. */
const MODERN: Sizes = { door: [105, 215], window: [190, 170], sill: 40, spacing: 320, least: 240, margin: 60, upper: 280 };
const DOOR_TARGETS: Record<string, string[]> = { HOUSE: ['PATH'], TOOL_SHED: ['PATH'], GARAGE_SHED: ['DRIVEWAY', 'PATH'] };
const HEADROOM = 10; // cm between an opening and the top of its wall
const BESIDE_DOOR = 40; // cm without a window
const MOST = { onWall: 24, inAll: 96 };

interface Wall {
  start: Point;
  along: Point;
  out: Point;
  length: number;
}
export interface Opening {
  kind: 'door' | 'gate' | 'window';
  isModern: boolean;
  wall: Wall;
  /** Its middle along the wall, its foot above the ground. */
  at: number;
  foot: number;
  width: number;
  height: number;
}

export const pointOn = ({ start, along, out }: Wall, s: number, proud = 0): Point => ({
  x: start.x + along.x * s + out.x * proud,
  y: start.y + along.y * s + out.y * proud,
});

function wallsOf(ring: Point[]): Wall[] {
  return ring.flatMap((start, i) => {
    const end = ring[(i + 1) % ring.length] ?? start;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (length < 1) return [];
    const along = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
    return [{ start, along, out: { x: along.y, y: -along.x }, length }];
  });
}

const nearestOn = (a: Point, b: Point, p: Point): Point => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { x: a.x + dx * t, y: a.y + dy * t };
};
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const least = <T>(list: T[], of: (item: T) => number): T | undefined =>
  list.reduce<T | undefined>((best, item) => (best === undefined || of(item) < of(best) ? item : best), undefined);

/** The nearest point of the paths a door of this kind looks for. */
function pathNear(kind: string, middle: Point, shapes: Drawable[]): Point | undefined {
  for (const target of DOOR_TARGETS[kind] ?? []) {
    const points = shapes.flatMap((d) => {
      if (d.objectType !== target || (d.kind !== 'polyline' && d.kind !== 'polygon')) return [];
      const line = d.kind === 'polygon' ? [...d.points, ...d.points.slice(0, 1)] : d.points;
      return line.slice(1).map((b, i) => nearestOn(line[i] ?? b, b, middle));
    });
    if (points.length) return least(points, (p) => gap(p, middle));
  }
  return undefined;
}

/** The middle of the box around an outline before it was turned: where the desktop holds an object. */
function middleOf(ring: Point[], turn: number): Point {
  const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const middle = (at: number[]) => (Math.min(...at) + Math.max(...at)) / 2;
  const [u, v] = [middle(ring.map((p) => p.x * c + p.y * s)), middle(ring.map((p) => p.y * c - p.x * s))];
  return { x: u * c - v * s, y: u * s + v * c };
}

/** The wall that faces the nearest path; without a path the longest, its front if there are two. */
function doorWall(kind: string, walls: Wall[], ring: Point[], turn: number, shapes: Drawable[]): Wall | undefined {
  const path = pathNear(kind, middleOf(ring, turn), shapes);
  if (path) {
    const facing = walls.filter((wall) => {
      const middle = pointOn(wall, wall.length / 2);
      return (path.x - middle.x) * wall.out.x + (path.y - middle.y) * wall.out.y > 0;
    });
    return least(facing.length ? facing : walls, (wall) => gap(path, nearestOn(wall.start, pointOn(wall, wall.length), path)));
  }
  const longest = Math.max(...walls.map(({ length }) => length));
  const [x, y] = [-Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
  // Rounded, or the noise of turning would decide between two that look the same way.
  return least(walls.filter(({ length }) => length >= longest - 1), ({ out }) => Math.round((out.x * x + out.y * y) * 1e6));
}

/** Where windows stand along a wall: evenly spaced, on either side of a door. */
function columns(length: number, o: Sizes, door: readonly [number, number] | null): number[] {
  const spread = (from: number, to: number, most: number) => {
    const count = Math.min(most, Math.max(1, Math.floor((to - from) / o.spacing)));
    return Array.from({ length: count }, (_, k) => from + ((k + 0.5) * (to - from)) / count);
  };
  if (!door) return spread(o.margin, length - o.margin, MOST.onWall);
  const sides = [[o.margin, door[0]], [door[1], length - o.margin]] as const;
  return sides.flatMap(([from, to]) => (to - from < o.window[0] ? [] : spread(from, to, MOST.onWall / 2)));
}

export function openingsOf(kind: string, outline: Point[], turn: number, roof: Roof, shapes: Drawable[]): Opening[] {
  const isModern = kind === 'HOUSE' && roof.style === 'flat';
  const o = isModern ? MODERN : SIZES[kind];
  const ring = ccw(outline);
  const walls = wallsOf(ring);
  const front = o && doorWall(kind, walls, ring, turn, shapes);
  if (!o || !front) return [];
  const found: Opening[] = [];
  /** How high the wall reaches over the whole width of an opening. */
  const room = (wall: Wall, at: number, width: number) =>
    Math.min(roof.wallTop(pointOn(wall, at - width / 2)), roof.wallTop(pointOn(wall, at + width / 2))) - HEADROOM;

  let clear: readonly [number, number] | null = null;
  const isGarage = kind === 'GARAGE_SHED';
  const width = isGarage ? Math.min(o.door[0], 0.75 * front.length) : o.door[0];
  const middle = front.length / 2;
  const height = Math.min(o.door[1], room(front, middle, width));
  if (front.length >= width + 2 * o.margin && height >= 0.8 * o.door[1]) {
    found.push({ kind: isGarage ? 'gate' : 'door', isModern, wall: front, at: middle, foot: 0, width, height });
    clear = [middle - width / 2 - BESIDE_DOOR, middle + width / 2 + BESIDE_DOOR];
  }

  let left = Math.min(o.most ?? MOST.inAll, MOST.inAll);
  const add = (wall: Wall, at: number, foot: number): boolean => {
    const [w, h] = o.window;
    if (room(wall, at, w) < foot + h) return false;
    found.push({ kind: 'window', isModern, wall, at, foot, width: w, height: h });
    return true;
  };
  for (const wall of [...walls].sort((a, b) => b.length - a.length)) {
    if (wall.length < o.least) continue;
    const door = wall === front ? clear : null;
    const below = columns(wall.length, o, door).filter((at) => {
      const isBuilt = left > 0 && add(wall, at, o.sill);
      if (isBuilt) left -= 1;
      return isBuilt;
    });
    if (o.upper) for (const at of door ? [...below, middle] : below) add(wall, at, o.sill + o.upper);
  }
  return found;
}

/** A box on a wall: from `s0` to `s1` along it, from `z0` to `z1` up, standing out of it by `proud`. */
function box(m: Mesh, wall: Wall, s0: number, s1: number, z0: number, z1: number, proud: number, color: Color, foot = 0): void {
  const at = (s: number, z: number, out: number) => {
    const { x, y } = pointOn(wall, s, out);
    return [x, y, z] as const;
  };
  const [a, b, c, d] = [at(s0, z0, proud), at(s1, z0, proud), at(s1, z1, proud), at(s0, z1, proud)];
  const [e, f, g, h] = [at(s0, z0, foot), at(s1, z0, foot), at(s1, z1, foot), at(s0, z1, foot)];
  m.quad(a, b, c, d, color);
  m.quad(d, c, g, h, color);
  m.quad(e, f, b, a, color);
  m.quad(e, a, d, h, color);
  m.quad(b, f, g, c, color);
}

/** Doors and windows as boxes on the walls, with the desktop's measures and colours. */
export function drawOpenings(c: Palette, m: Mesh, openings: Opening[]): void {
  for (const { kind, isModern, wall, at, foot, width, height } of openings) {
    const [s0, s1, z1] = [at - width / 2, at + width / 2, foot + height];
    const put = (a: number, b: number, low: number, high: number, proud: number, color: Color, from = 0) =>
      box(m, wall, a, b, low, high, proud, color, from);
    const frame = kind === 'window' ? (isModern ? 4.5 : 6) : isModern ? 5 : 7;
    const rim = kind === 'gate' ? shade(c.metal, 0.6) : isModern ? c.iron : c.frame;
    const [deep, thin] = kind === 'gate' ? [2.5, 1.5] : [isModern ? 3 : 3.5, 2];
    put(s0, s0 + frame, foot, z1, deep, rim);
    put(s1 - frame, s1, foot, z1, deep, rim);
    put(s0 + frame, s1 - frame, z1 - frame, z1, deep, rim);
    const [a, b] = [s0 + frame, s1 - frame];
    if (kind === 'window') {
      put(a, b, foot, foot + frame, deep, rim);
      m.paint(GLASS, () => put(a, b, foot + frame, z1 - frame, 1, c.pane));
      if (!isModern) {
        const bar = foot + 0.62 * height;
        put(at - 2, at + 2, foot + frame, z1 - frame, 2.5, rim);
        put(a, b, bar - 2, bar + 2, 2.5, rim);
      }
      put(s0 - 4, s1 + 4, foot - 5, foot, isModern ? 3 : 5, isModern ? rim : shade(c.stone, 1.1));
    } else if (kind === 'gate') {
      const step = (z1 - frame) / 4;
      for (let k = 0; k < 4; k += 1) {
        put(a, b, k * step, (k + 1) * step - 1.5, thin, c.gate);
        put(a, b, (k + 1) * step - 1.5, (k + 1) * step, 0.6, rim);
      }
    } else {
      const handle = Math.min(100, height / 2);
      put(a, b, 0, z1 - frame, thin, c.door);
      // Two fields set into the door, and a handle.
      const [mid, edge] = [(z1 - frame) * 0.45, width * 0.13];
      for (const [low, high] of [[edge, mid - 5], [mid + 5, z1 - frame - edge]] as const) put(a + edge, b - edge, low, high, thin + 0.8, shade(c.door, 1.14));
      put(b - 10, b - 7, handle, handle + 14, thin + 3.5, c.brass, thin);
      put(s0 - 10, s1 + 10, 0, 4, 9, c.stone);
    }
  }
}
