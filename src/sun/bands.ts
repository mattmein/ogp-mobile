/** Areas of equal sun, like the heights on a hiking map. Desktop: core/heatmap_render.py. */
import { areaOf, type Point } from '../core/geometry';
import type { Grid } from './hours';

/** Hours from one line to the next. */
export const STEP_HOURS = 2;
/** An island smaller than this is left out, in cells: a map of single leaves helps nobody. */
export const SMALLEST = 10;
/** Corners this close to the line between their neighbours are left out, in cells. */
const SLACK = 0.2;

export interface Contour {
  hours: number;
  /** Closed lines with at least so many hours on their left. */
  loops: Point[][];
}

/** Three cells wide, there and across: hard edges of shadows become a slope a line can follow. */
export function smoothed(field: Float32Array, { cols, rows }: Grid, passes = 2): Float32Array {
  let from = field;
  const blur = (count: number, step: number, lines: number, stride: number) => {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) {
      for (let i = 0; i < count; i += 1) {
        const at = line * stride + i * step;
        const here = from[at] ?? 0;
        const [before, after] = [i ? from[at - step] : here, i < count - 1 ? from[at + step] : here];
        to[at] = ((before ?? 0) + here + (after ?? 0)) / 3;
      }
    }
    from = to;
  };
  for (let pass = 0; pass < passes; pass += 1) {
    blur(cols, 1, rows, cols);
    blur(rows, cols, cols, 1);
  }
  return from;
}

/** By which corners of a square have enough sun (1 south-west, 2 south-east, 4 north-east, 8 north-west): the sides a line runs between. */
const SIDES = ['', 'SW', 'ES', 'EW', 'NE', 'SWNE', 'NS', 'NW', 'WN', 'SN', 'ESWN', 'EN', 'WE', 'SE', 'WS', ''];

/** Marching squares over the middles of the cells; around the map there is no sun, so every line closes. */
export function contour(field: Float32Array, grid: Grid, hours: number): Point[][] {
  const { cols, rows } = grid;
  const width = cols + 2;
  const valueAt = (col: number, row: number) =>
    col < 0 || row < 0 || col >= cols || row >= rows ? -1 : (field[row * cols + col] ?? 0);
  // A crossing lies on the side of a square that starts at one cell and goes east (even) or north (odd).
  const next = new Map<number, number>();
  const keyOf = (side: string, col: number, row: number) => {
    const at = (c: number, r: number) => ((r + 1) * width + c + 1) * 2;
    if (side === 'S') return at(col, row);
    if (side === 'N') return at(col, row + 1);
    return (side === 'W' ? at(col, row) : at(col + 1, row)) + 1;
  };
  for (let row = -1; row < rows; row += 1) {
    let left = valueAt(-1, row) >= hours ? 1 : 0;
    if (valueAt(-1, row + 1) >= hours) left |= 8;
    for (let col = -1; col < cols; col += 1) {
      const right = (valueAt(col + 1, row) >= hours ? 2 : 0) | (valueAt(col + 1, row + 1) >= hours ? 4 : 0);
      const sides = SIDES[left | right] ?? '';
      for (let i = 0; i < sides.length; i += 2) {
        next.set(keyOf(sides[i] ?? '', col, row), keyOf(sides[i + 1] ?? '', col, row));
      }
      left = (right & 2 ? 1 : 0) | (right & 4 ? 8 : 0);
    }
  }
  const pointOf = (key: number): Point => {
    const [cell, isUp] = [key >> 1, key & 1];
    const [col, row] = [(cell % width) - 1, Math.floor(cell / width) - 1];
    const [a, b] = [valueAt(col, row), isUp ? valueAt(col, row + 1) : valueAt(col + 1, row)];
    const share = (hours - a) / (b - a);
    return {
      x: grid.x + (col + 0.5 + (isUp ? 0 : share)) * grid.cell,
      y: grid.y + (row + 0.5 + (isUp ? share : 0)) * grid.cell,
    };
  };
  const loops: Point[][] = [];
  for (const start of next.keys()) {
    const loop: Point[] = [];
    for (let key: number | undefined = start; key !== undefined; ) {
      const following: number | undefined = next.get(key);
      if (following === undefined) break;
      next.delete(key);
      loop.push(pointOf(key));
      key = following;
    }
    // What lies inside a small island is smaller still, so no area ever loses the one below it.
    if (Math.abs(areaOf(loop)) > SMALLEST * grid.cell ** 2) loops.push(thinned(loop, SLACK * grid.cell));
  }
  return loops;
}

/** The same line with fewer corners (Douglas-Peucker). */
function thinned(line: Point[], slack: number): Point[] {
  const kept = new Set([0, line.length >> 1]);
  const spans: [number, number][] = [[0, line.length >> 1], [line.length >> 1, line.length]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span;
    const [a, b] = [line[from], line[to % line.length]];
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let [far, at] = [slack, 0];
    for (let i = from + 1; i < to; i += 1) {
      const p = line[i] ?? a;
      const away = Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
      if (away > far) [far, at] = [away, i];
    }
    if (!at) continue;
    kept.add(at);
    spans.push([from, at], [at, to]);
  }
  return line.filter((_, i) => kept.has(i));
}
