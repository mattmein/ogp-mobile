/**
 * How long the sun reaches every spot of the garden: the desktop's hours-of-sun map
 * (core/shade_aggregation.py), with its grid and its steps through the day.
 *
 * A shadow is an outline. Where it begins in a row of cells its weight is added, where it ends
 * taken off again; one walk over the row then knows how much of the sun every cell gets.
 */
import { areaOf, type Point } from '../core/geometry';
import { STEP, type Sun } from './position';

export interface Grid {
  /** The south-west corner in centimetres; row 0 is the southern one. */
  x: number;
  y: number;
  cell: number;
  cols: number;
  rows: number;
}

export interface Spot extends Point {
  z: number;
}

/** What stands between a lower outline and an upper one with as many corners, counter-clockwise. */
export interface Body {
  foot: Spot[];
  head: Spot[];
}

/** The crown of a tree: an ellipsoid. */
export interface Crown {
  center: Point;
  radius: number;
  from: number;
  to: number;
}

export interface Caster {
  id: string;
  parts: (Body | Crown)[];
  /** The share of the sun that gets through it; 0 for what is solid. */
  through: number | ((sun: Sun) => number);
  /** A plant does not shade its own place: that is where it gets its sun. */
  own: Point[] | null;
}

/** So much darkness lets nothing through, however many shadows meet. */
const SOLID = 64;
const weightOf = (through: number) => (through <= 0 ? SOLID : -Math.log(Math.min(1, through)));

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

const SIDES = 24;
const CIRCLE = Array.from({ length: SIDES }, (_, i) => {
  const t = (i / SIDES) * 2 * Math.PI;
  return { x: Math.cos(t), y: Math.sin(t) };
});

function crownShadow({ center, radius, from, to }: Crown, sun: Sun, floor: number): Point[] {
  if (to <= floor) return [];
  const [middle, half] = [(from + to) / 2 - floor, (to - from) / 2];
  // The ellipsoid is a ball that is moved and stretched; so is the shadow of that ball.
  const reach = Math.hypot(sun.x, sun.y);
  const [ux, uy] = [sun.x / reach, sun.y / reach];
  const long = Math.hypot(radius, half * reach);
  return CIRCLE.map((p) => ({
    x: center.x + sun.x * middle + ux * p.x * long - uy * p.y * radius,
    y: center.y + sun.y * middle + uy * p.x * long + ux * p.y * radius,
  }));
}

/** On ground `floor` centimetres above the garden's. Every edge that faces the shadow lends it its upper end. */
function bodyShadow({ foot, head }: Body, sun: Sun, floor: number): Point[] {
  if (head.every((p) => p.z <= floor)) return [];
  const fall = (p: Spot): Point => {
    const z = Math.max(p.z - floor, 0);
    return { x: p.x + sun.x * z, y: p.y + sun.y * z };
  };
  let [low, high] = [foot.map(fall), head.map(fall)];
  // The upper side of a steep roof is seen from below when the sun is behind it.
  if (areaOf(low) < 0) [low, high] = [low.reverse(), high.reverse()];
  return low.flatMap((a, i) => {
    const next = (i + 1) % low.length;
    const [b, c, d] = [low[next] ?? a, high[i] ?? a, high[next] ?? a];
    return cross(a, b, c) < 0 ? [c, d] : [a, b];
  });
}

export const shadowOf = (part: Body | Crown, sun: Sun, floor = 0): Point[] =>
  'foot' in part ? bodyShadow(part, sun, floor) : crownShadow(part, sun, floor);

/** One number more than cells in a row: a shadow may end behind the last one. */
export const emptyLayer = (grid: Grid) => new Float64Array((grid.cols + 1) * grid.rows);

/** Puts an outline into a layer: the middle of a cell decides whether it is inside. */
export function put(layer: Float64Array, grid: Grid, ring: Point[], weight: number): void {
  const { cols, rows, cell } = grid;
  let from = ring.at(-1);
  for (const to of ring) {
    const a = from as Point;
    from = to;
    if (a.y === to.y) continue;
    const isUp = a.y < to.y;
    const [low, high] = isUp ? [a, to] : [to, a];
    const first = Math.max(0, Math.ceil((low.y - grid.y) / cell - 0.5));
    const last = Math.min(rows, Math.ceil((high.y - grid.y) / cell - 0.5));
    const slope = (high.x - low.x) / (high.y - low.y);
    const sign = isUp ? -weight : weight;
    for (let row = first; row < last; row += 1) {
      const x = low.x + (grid.y + (row + 0.5) * cell - low.y) * slope;
      const col = Math.min(cols, Math.max(0, Math.ceil((x - grid.x) / cell - 0.5)));
      const at = row * (cols + 1) + col;
      layer[at] = (layer[at] ?? 0) + sign;
    }
  }
}

/** Calls back for every cell with what lies over it. */
export function eachCell(layer: Float64Array, grid: Grid, visit: (cell: number, weight: number) => void): void {
  for (let row = 0, at = 0, cell = 0; row < grid.rows; row += 1, at += 1) {
    let weight = 0;
    for (let col = 0; col < grid.cols; col += 1, at += 1, cell += 1) {
      weight += layer[at] ?? 0;
      visit(cell, weight);
    }
  }
}

/**
 * Hours of sun for every cell, on ground `floor` centimetres above the garden's.
 * It stops after every step of the day, so that a slow phone can do something else in between.
 */
export function* sunHours(grid: Grid, suns: Sun[], casters: Caster[], floor = 0): Generator<void, Float32Array> {
  const hours = new Float32Array(grid.cols * grid.rows);
  const step = STEP / 60;
  const layer = emptyLayer(grid);
  for (const sun of suns) {
    layer.fill(0);
    for (const { parts, through, own } of casters) {
      const weight = weightOf(typeof through === 'number' ? through : through(sun));
      if (!weight) continue;
      for (const part of parts) put(layer, grid, shadowOf(part, sun, floor), weight);
      const foot = parts[0];
      // Only what stands on this very ground covers its own place.
      if (own && foot && 'foot' in foot && (foot.foot[0]?.z ?? 0) <= floor && (foot.head[0]?.z ?? 0) > floor) {
        put(layer, grid, own, -weight);
      }
    }
    eachCell(layer, grid, (cell, weight) => {
      if (weight < 1e-6) hours[cell] = (hours[cell] ?? 0) + step;
      else if (weight < 20) hours[cell] = (hours[cell] ?? 0) + step * Math.exp(-weight);
    });
    yield;
  }
  return hours;
}
