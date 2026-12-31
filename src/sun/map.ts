/** The sun map of a garden: how many hours of sun every spot gets on a day, as areas and lines. */
import { type Bounds, boundsOf, drawables, type Point } from '../core/geometry';
import type { Place } from '../core/plan';
import type { IsoDate, PlanModel } from '../core/types';
import { type Contour, contour, SMALLEST, smoothed, STEP_HOURS } from './bands';
import { type Scene, sceneOf } from './casters';
import { eachCell, emptyLayer, type Grid, put, sunHours } from './hours';
import { daylight, type Sun } from './position';

/** The desktop's cells. Only a very large plan gets larger ones. */
const CELL = 10; // cm
const MOST_CELLS = 200_000;
/** Ground shown around the garden. */
const MARGIN = 100; // cm
/** How long it may work before the screen gets its turn. */
const SLICE = 10; // ms

export interface SunMap {
  day: IsoDate;
  frame: Bounds;
  /** The areas that occur, by the hours they begin with. */
  bands: number[];
  /** From little sun to much: every area lies on the one before. */
  contours: Contour[];
}

function cellsIn(grid: Grid, rings: Point[][]): Uint8Array {
  const layer = emptyLayer(grid);
  for (const ring of rings) put(layer, grid, ring, 1);
  const inside = new Uint8Array(grid.cols * grid.rows);
  eachCell(layer, grid, (cell, count) => {
    if (count > 0.5) inside[cell] = 1;
  });
  return inside;
}

/** The part of a grid around some outlines. */
function around(grid: Grid, { minX, minY, maxX, maxY }: Bounds): Grid & { col: number; row: number } {
  const clamp = (n: number, most: number) => Math.min(most, Math.max(0, n));
  const [col, row] = [clamp(Math.floor((minX - grid.x) / grid.cell), grid.cols), clamp(Math.floor((minY - grid.y) / grid.cell), grid.rows)];
  return {
    x: grid.x + col * grid.cell, y: grid.y + row * grid.cell, cell: grid.cell, col, row,
    cols: clamp(Math.ceil((maxX - grid.x) / grid.cell), grid.cols) - col,
    rows: clamp(Math.ceil((maxY - grid.y) / grid.cell), grid.rows) - row,
  };
}

/** Under a house nobody asks for the sun: the ground around it goes on there, or all lines would meet at its walls. */
function fillIn(hours: Float32Array, hidden: Uint8Array, { cols }: Grid): void {
  const isNextTo = (a: number, b: number) => b >= 0 && b < hours.length && (Math.abs(a - b) === cols || Math.floor(a / cols) === Math.floor(b / cols));
  const neighbours = (cell: number) => [cell - 1, cell + 1, cell - cols, cell + cols].filter((other) => isNextTo(cell, other));
  let edge = [...hidden.keys()].filter((cell) => hidden[cell] && neighbours(cell).some((other) => !hidden[other]));
  while (edge.length) {
    const values = edge.map((cell) => {
      const known = neighbours(cell).filter((other) => !hidden[other]);
      return known.reduce((sum, other) => sum + (hours[other] ?? 0), 0) / known.length;
    });
    edge.forEach((cell, i) => {
      hours[cell] = values[i] ?? 0;
      hidden[cell] = 0;
    });
    edge = [...new Set(edge.flatMap(neighbours))].filter((cell) => hidden[cell]);
  }
}

/** Hours of sun for every cell: of the ground, and of the soil where a bed is raised. */
export function* gardenHours(
  { casters, beds, solids }: Scene, suns: Sun[], grid: Grid,
): Generator<void, { hours: Float32Array; hidden: Uint8Array }> {
  const hours = yield* sunHours(grid, suns, casters);
  const hidden = cellsIn(grid, solids);
  for (const floor of new Set(beds.map((bed) => bed.floor))) {
    const level = beds.filter((bed) => bed.floor === floor);
    const rings = level.map((bed) => bed.ring);
    const part = around(grid, boundsOf([{ kind: 'polygon', points: rings.flat() }]));
    if (part.cols < 1 || part.rows < 1) continue;
    const own = new Set(level.map((bed) => bed.id));
    const found = yield* sunHours(part, suns, casters.filter((caster) => !own.has(caster.id)), floor);
    cellsIn(part, rings).forEach((isInside, i) => {
      if (!isInside) return;
      const cell = (part.row + Math.floor(i / part.cols)) * grid.cols + part.col + (i % part.cols);
      hours[cell] = found[i] ?? 0;
      hidden[cell] = 0;
    });
  }
  return { hours, hidden };
}

export function gridFor(box: Bounds): Grid {
  const [width, height] = [box.maxX - box.minX + 2 * MARGIN, box.maxY - box.minY + 2 * MARGIN];
  const cell = Math.max(CELL, Math.ceil(Math.sqrt((width * height) / MOST_CELLS)));
  const snap = (n: number) => Math.floor((n - MARGIN) / cell) * cell;
  return { x: snap(box.minX), y: snap(box.minY), cell, cols: Math.ceil(width / cell) + 1, rows: Math.ceil(height / cell) + 1 };
}

function* drawMap(plan: PlanModel, place: Place, day: IsoDate): Generator<void, SunMap | null> {
  const shapes = drawables(plan);
  const box = boundsOf(shapes);
  if (!box) return null;
  const grid = gridFor(box);
  const { hours, hidden } = yield* gardenHours(sceneOf(plan, shapes, day), daylight(place, day), grid);
  fillIn(hours, hidden, grid);
  yield;
  const field = smoothed(hours, grid);
  const counts: number[] = [];
  for (const value of field) {
    const band = Math.floor(value / STEP_HOURS);
    counts[band] = (counts[band] ?? 0) + 1;
  }
  const contours: Contour[] = [];
  for (let level = STEP_HOURS; level < counts.length * STEP_HOURS; level += STEP_HOURS) {
    contours.push({ hours: level, loops: contour(field, grid, level) });
    yield;
  }
  // The lines around the map run outside the outermost middles of cells: they are cut off there.
  const edge = grid.cell / 2;
  return {
    day,
    frame: {
      minX: grid.x + edge, minY: grid.y + edge,
      maxX: grid.x + grid.cols * grid.cell - edge, maxY: grid.y + grid.rows * grid.cell - edge,
    },
    bands: [...counts.keys()]
      .filter((band) => (counts[band] ?? 0) > 3 * SMALLEST && (!band || contours[band - 1]?.loops.length))
      .map((band) => band * STEP_HOURS),
    contours,
  };
}

const kept = new WeakMap<PlanModel, Map<IsoDate, SunMap | null>>();

/** Null where the plan has nothing to show, or where nobody waits for it any more. */
export async function sunMapOf(plan: PlanModel, place: Place, day: IsoDate, isStale: () => boolean): Promise<SunMap | null> {
  const maps = kept.get(plan) ?? new Map<IsoDate, SunMap | null>();
  kept.set(plan, maps);
  const known = maps.get(day);
  if (known !== undefined) return known;
  const work = drawMap(plan, place, day);
  let until = performance.now() + SLICE;
  let step = work.next();
  while (!step.done) {
    if (performance.now() > until) {
      await new Promise((resolve) => setTimeout(resolve));
      if (isStale()) return null;
      until = performance.now() + SLICE;
    }
    step = work.next();
  }
  maps.set(day, step.value);
  return step.value;
}
