/**
 * What the plan view draws, in scene centimetres with Y pointing UP, already turned and
 * moved the way Qt does it on the desktop. Pure: no DOM, no screen pixels.
 */
import { membersOf } from './areas';
import { ownFill, ownLine, type Paint } from './colors';
import { isDict } from './plan';
import type { PlanModel, RawObject } from './types';

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** What an object looks like; the palette knows only these. */
export type Category =
  | 'house'
  | 'glass'
  | 'paved'
  | 'water'
  | 'bed'
  | 'lawn'
  | 'hedge'
  | 'wood'
  | 'furniture'
  | 'line'
  | 'plant-tree'
  | 'plant-shrub'
  | 'plant-perennial'
  | 'text';

/** Angles are degrees, counter-clockwise on the plan. */
export type Shape =
  | { kind: 'circle'; center: Point; radius: number }
  | { kind: 'ellipse'; center: Point; rx: number; ry: number; angle: number }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'polyline'; points: Point[]; strokeWidth: number }
  | { kind: 'text'; anchor: Point; em: number; angle: number; lines: string[] };

export type Drawable = Shape & {
  id: string;
  /** The desktop's ObjectType name; empty for a free curve. */
  objectType: string;
  category: Category;
  role: 'plant' | 'bed' | null;
  /** The object's own name as stored in the file. */
  label: string;
  /** How far it is turned on the plan, in degrees, its groups included. */
  turn: number;
  /** Colours somebody has given it; null: the desktop's default, so the app's own palette. */
  fill: Paint | null;
  line: Paint | null;
};

const CATEGORY_TYPES: [Category, string][] = [
  ['house', 'HOUSE GARAGE_SHED TOOL_SHED'],
  ['glass', 'GREENHOUSE COLD_FRAME'],
  ['paved', 'TERRACE_PATIO DRIVEWAY PATH'],
  ['water', 'POND_POOL HOT_TUB RAIN_BARREL BIRD_BATH'],
  ['bed', 'GARDEN_BED RAISED_BED CONTAINER CONTAINER_ROUND WALL_PLANTER PLANTER_POT MULCH'],
  ['lawn', 'LAWN'],
  ['hedge', 'HEDGE_POLYGON HEDGE_SECTION'],
  [
    'wood',
    'PERGOLA TRELLIS COMPOST_BIN SANDBOX BENCH CHAIR TABLE_RECTANGULAR TABLE_ROUND PICNIC_TABLE LOUNGER SWING HAMMOCK',
  ],
  ['line', 'FENCE WALL ROOF_RIDGE STRING_LIGHTS'],
  ['plant-tree', 'TREE'],
  ['plant-shrub', 'SHRUB'],
  ['plant-perennial', 'PERENNIAL'],
];
const CATEGORY = new Map(
  CATEGORY_TYPES.flatMap(([category, types]) => types.split(' ').map((t) => [t, category] as const)),
);

function categoryOf(raw: RawObject, shape: Shape, isPlant: boolean): Category {
  if (shape.kind === 'text') return 'text';
  if (raw.path_fence_style === 'HEDGE_FENCE') return 'hedge';
  const known = CATEGORY.get(raw.object_type ?? '');
  if (isPlant && !known?.startsWith('plant-')) return 'plant-perennial';
  // The rest is small equipment and generic shapes; an unknown line stays a line.
  return known ?? (shape.kind === 'polyline' ? 'line' : 'furniture');
}

// --- reading -------------------------------------------------------------------------

/** NaN marks what cannot be read; `isSound` drops the whole object then. */
const num = (value: unknown, fallback = NaN): number =>
  value === undefined ? fallback : typeof value === 'number' ? value : NaN;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const pointOf = (value: unknown): Point =>
  isDict(value) ? { x: num(value.x), y: num(value.y) } : { x: NaN, y: NaN };
const pointsOf = (value: unknown): Point[] => (Array.isArray(value) ? value.map(pointOf) : []);
const range = (count: number): number[] => Array.from({ length: count + 1 }, (_, i) => i / count);

function arcPoints(raw: RawObject): Point[] {
  const center = { x: num(raw.center_x), y: num(raw.center_y) };
  const span = num(raw.span_deg);
  const steps = Math.min(72, Math.max(1, Math.ceil(Math.abs(span) / 5) || 1));
  return range(steps).map((t) => {
    const angle = ((num(raw.start_deg) + span * t) * Math.PI) / 180;
    const radius = num(raw.radius);
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
}

function bezierPoints(raw: RawObject): Point[] {
  const anchors = pointsOf(raw.anchors);
  const into = pointsOf(raw.handles_in);
  const out = pointsOf(raw.handles_out);
  return anchors.slice(1).flatMap((end, i) => {
    const [a, b, c] = [anchors[i], out[i], into[i + 1]];
    if (!a || !b || !c) return [];
    return range(32).map((t) => {
      const s = 1 - t;
      const mix = (k: 'x' | 'y') =>
        s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * end[k];
      return { x: mix('x'), y: mix('y') };
    });
  });
}

/** Desktop: TextItem draws whole points at 96 dpi, one pixel being one centimetre. */
const emOf = (fontSize: number): number =>
  (Math.max(1, Math.round((fontSize * 72) / 2.54)) * 96) / 72;

/** An object in its own frame, not yet turned. */
interface Leaf {
  shape: Shape;
  /** The box Qt measures the object with: a turn pivots about its middle. */
  box: Bounds;
  angle: number;
}

function readText(raw: RawObject): Leaf | null {
  const lines = str(raw.content).split('\n');
  if (!lines.join('').trim()) return null;
  const anchor = { x: num(raw.x, 0), y: num(raw.y, 0) };
  const em = emOf(num(raw.font_size, 1));
  const size = textSize(em, lines);
  // Stored relative to the anchor, with Y running down: the item is mirrored after its turn.
  const saved = isDict(raw.bounds) ? raw.bounds : {};
  const center = isDict(raw.transform_origin)
    ? pointOf(raw.transform_origin)
    : {
        x: num(saved.x, 0) + num(saved.width, size.width) / 2,
        y: num(saved.y, 0) + num(saved.height, size.height) / 2,
      };
  const middle = { x: anchor.x + center.x, y: anchor.y - center.y };
  return {
    shape: { kind: 'text', anchor, em, angle: 0, lines },
    box: around(middle, size.width / 2, size.height / 2),
    angle: -num(raw.rotation_angle, 0),
  };
}

function readLeaf(raw: RawObject): Leaf | null {
  const angle = num(raw.rotation_angle, 0);
  const center = { x: num(raw.center_x), y: num(raw.center_y) };
  switch (raw.type) {
    case 'circle': {
      const radius = num(raw.radius);
      return { shape: { kind: 'circle', center, radius }, box: around(center, radius, radius), angle };
    }
    case 'ellipse': {
      const [rx, ry] = [num(raw.semi_x, 50), num(raw.semi_y, 30)];
      return { shape: { kind: 'ellipse', center, rx, ry, angle: 0 }, box: around(center, rx, ry), angle };
    }
    case 'rectangle': {
      const [x, y] = [num(raw.x), num(raw.y)];
      const box = { minX: x, minY: y, maxX: x + num(raw.width), maxY: y + num(raw.height) };
      return { shape: { kind: 'polygon', points: cornersOf(box) }, box, angle };
    }
    case 'polygon': {
      const points = pointsOf(raw.points);
      if (points.length < 3) return null;
      const box = polygonStrokeBox(points, num(raw.stroke_width, 2));
      return { shape: { kind: 'polygon', points }, box, angle };
    }
    case 'polyline': {
      const points = pointsOf(raw.points);
      if (points.length < 2) return null;
      const strokeWidth = num(raw.stroke_width, 3);
      // Desktop: a styled line reserves room for its decoration (style_paint_reach).
      const isStyled = str(raw.path_fence_style || 'NONE') !== 'NONE';
      const half = isStyled ? 2 * strokeWidth + 4 : strokeWidth / 2;
      const box = lineStrokeBox(points, half, strokeWidth / 2 + 5);
      return { shape: { kind: 'polyline', points, strokeWidth }, box, angle };
    }
    case 'arc':
    case 'bezier': {
      const points = raw.type === 'arc' ? arcPoints(raw) : bezierPoints(raw);
      if (points.length < 2) return null;
      const shape: Shape = { kind: 'polyline', points, strokeWidth: num(raw.stroke_width, 1.5) };
      return { shape, box: boxAround(points), angle: 0 };
    }
    case 'text':
      return readText(raw);
    default:
      return null; // picture, construction aid, callout, pin
  }
}

function isSound(shape: Shape): boolean {
  const finite = (...values: number[]) => values.every(Number.isFinite);
  switch (shape.kind) {
    case 'circle':
      return finite(shape.center.x, shape.center.y, shape.radius) && shape.radius > 0;
    case 'ellipse':
      return (
        finite(shape.center.x, shape.center.y, shape.rx, shape.ry, shape.angle) &&
        shape.rx > 0 &&
        shape.ry > 0
      );
    case 'text':
      return finite(shape.anchor.x, shape.anchor.y, shape.em, shape.angle);
    case 'polyline':
      if (!finite(shape.strokeWidth) || shape.strokeWidth < 0) return false;
  }
  return shape.points.every((p) => finite(p.x, p.y));
}

// --- turning and moving --------------------------------------------------------------

function turned(p: Point, pivot: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [dx, dy] = [p.x - pivot.x, p.y - pivot.y];
  return { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos };
}

/** Each segment with its direction, repeated points left out like Qt's stroker does. */
function segments(all: Point[]): { start: Point; end: Point; along: Point }[] {
  const points = all.filter((p, i) => p.x !== all[i - 1]?.x || p.y !== all[i - 1]?.y);
  return points.slice(1).map((end, i) => {
    const start = points[i] ?? end;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    return { start, end, along: { x: (end.x - start.x) / length, y: (end.y - start.y) / length } };
  });
}

/** The two points `forward` along a direction and `side` to its left and right. */
const beside = (at: Point, along: Point, forward: number, side: number): Point[] =>
  [side, -side].map((s) => ({
    x: at.x + along.x * forward - along.y * s,
    y: at.y + along.y * forward + along.x * s,
  }));

/** Qt strokes a polygon for its box as an OPEN line with square caps and flat corners. */
function polygonStrokeBox(points: Point[], width: number): Bounds {
  const half = width / 2;
  const parts = segments(points);
  return boxAround([
    ...points,
    ...parts.flatMap(({ start, end, along }, i) => [
      ...beside(start, along, i === 0 ? -half : 0, half),
      ...beside(end, along, i === parts.length - 1 ? half : 0, half),
    ]),
  ]);
}

/** Round ends: Qt's box includes the Bézier control points of the two caps. */
function lineStrokeBox(points: Point[], half: number, margin: number): Bounds {
  const control = half * 0.5522847498;
  const parts = segments(points);
  const [first, last] = [parts[0], parts.at(-1)];
  const box = boxAround([
    ...points.flatMap((p) => cornersOf(around(p, half, half))),
    ...(first && last
      ? [
          ...beside(first.start, first.along, -control, half),
          ...beside(first.start, first.along, -half, control),
          ...beside(last.end, last.along, control, half),
          ...beside(last.end, last.along, half, control),
        ]
      : []),
  ]);
  return around(middleOf(box), (box.maxX - box.minX) / 2 + margin, (box.maxY - box.minY) / 2 + margin);
}

/** Turns a shape about `pivot`, then shifts it. */
function moved(shape: Shape, pivot: Point, degrees: number, dx: number, dy: number): Shape {
  const map = (p: Point): Point => {
    const q = turned(p, pivot, degrees);
    return { x: q.x + dx, y: q.y + dy };
  };
  switch (shape.kind) {
    case 'circle':
      return { ...shape, center: map(shape.center) };
    case 'ellipse':
      return { ...shape, center: map(shape.center), angle: shape.angle + degrees };
    case 'text':
      return { ...shape, anchor: map(shape.anchor), angle: shape.angle + degrees };
    default:
      return { ...shape, points: shape.points.map(map) };
  }
}

interface Placed {
  raw: RawObject;
  /** A group is the layered unit: the outermost group with a layer decides. */
  layer: string;
  shape: Shape;
  turn: number;
}

/** An object's visible parts and its box, both in the frame it lies in. */
interface Placement {
  parts: Placed[];
  frame: Bounds | null;
}

function placeGroup(raw: RawObject): Placement {
  const members = Array.isArray(raw.children) ? raw.children.filter(isDict).map(place) : [];
  const box = boxAround(members.flatMap((m) => (m.frame ? cornersOf(m.frame) : [])));
  const angle = num(raw.rotation, 0) || 0;
  // Plans from before the centre pivot: a "smart symbol" turned about its local origin.
  const pivot = isDict(raw.transform_origin)
    ? pointOf(raw.transform_origin)
    : isDict(raw.smart_symbol)
      ? { x: 0, y: 0 }
      : middleOf(box);
  const base = isDict(raw.transform) ? raw.transform : {};
  const dx = num(raw.x, 0) + num(base.dx, 0);
  const dy = num(raw.y, 0) + num(base.dy, 0);
  const parts = members
    .flatMap((m) => m.parts)
    .map((part) => ({
      raw: part.raw,
      layer: str(raw.layer_id) || part.layer,
      shape: moved(part.shape, pivot, angle, dx, dy),
      turn: part.turn + angle,
    }))
    .filter((part) => isSound(part.shape));
  const corners = cornersOf(box).map((p) => turned(p, pivot, angle));
  return {
    parts,
    frame: parts.length ? boxAround(corners.map((p) => ({ x: p.x + dx, y: p.y + dy }))) : null,
  };
}

function place(raw: RawObject): Placement {
  if (raw.type === 'group') return placeGroup(raw);
  const leaf = readLeaf(raw);
  if (!leaf) return { parts: [], frame: null };
  const pivot = middleOf(leaf.box);
  const shape = leaf.angle ? moved(leaf.shape, pivot, leaf.angle, 0, 0) : leaf.shape;
  if (!isSound(shape)) return { parts: [], frame: null };
  return {
    parts: [{ raw, layer: str(raw.layer_id), shape, turn: leaf.angle }],
    frame: boxAround(cornersOf(leaf.box).map((p) => turned(p, pivot, leaf.angle))),
  };
}

/** Everything visible, bottom to top. What cannot be read is left out, never thrown. */
export function drawables(plan: PlanModel): Drawable[] {
  return plan.objects
    .flatMap((raw) => place(raw).parts)
    .filter(({ layer }) => !plan.hiddenLayers.has(layer))
    .map(({ raw, shape, turn }) => {
      const id = str(raw.item_id);
      const isPlant = plan.plantById.has(id);
      return {
        ...shape,
        id,
        objectType: str(raw.object_type),
        category: categoryOf(raw, shape, isPlant),
        role: isPlant ? 'plant' : plan.bedById.has(id) ? 'bed' : null,
        label: str(raw.name),
        turn,
        fill: ownFill(raw),
        line: ownLine(raw),
      };
    });
}

// --- measuring -----------------------------------------------------------------------

function boxAround(points: Point[]): Bounds {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { x, y } of points) {
    box.minX = Math.min(box.minX, x);
    box.minY = Math.min(box.minY, y);
    box.maxX = Math.max(box.maxX, x);
    box.maxY = Math.max(box.maxY, y);
  }
  return box;
}

const around = ({ x, y }: Point, dx: number, dy: number): Bounds => ({
  minX: x - dx,
  minY: y - dy,
  maxX: x + dx,
  maxY: y + dy,
});

const cornersOf = (box: Bounds): Point[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
];

export const middleOf = (box: Bounds): Point => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
});

/** An estimate: only the browser knows a font's real widths. */
function textSize(em: number, lines: string[]): { width: number; height: number } {
  const longest = Math.max(...lines.map((line) => line.length));
  return { width: longest * em * 0.52, height: lines.length * em * 1.2 };
}

function outline(shape: Shape): Point[] {
  switch (shape.kind) {
    case 'circle':
    case 'ellipse': {
      const [rx, ry] = shape.kind === 'circle' ? [shape.radius, shape.radius] : [shape.rx, shape.ry];
      const angle = shape.kind === 'circle' ? 0 : (shape.angle * Math.PI) / 180;
      const w = Math.hypot(rx * Math.cos(angle), ry * Math.sin(angle));
      const h = Math.hypot(rx * Math.sin(angle), ry * Math.cos(angle));
      return cornersOf(around(shape.center, w, h));
    }
    case 'text': {
      const { x, y } = shape.anchor;
      const { width, height } = textSize(shape.em, shape.lines);
      return cornersOf({ minX: x, minY: y - height, maxX: x + width, maxY: y }).map((p) => turned(p, shape.anchor, shape.angle));
    }
    default:
      return shape.points;
  }
}

/** The box around all shapes (a line's width is not counted); null without any. */
export function boundsOf(shapes: readonly [Shape, ...Shape[]]): Bounds;
export function boundsOf(shapes: readonly Shape[]): Bounds | null;
export function boundsOf(shapes: readonly Shape[]): Bounds | null {
  return shapes.length ? boxAround(shapes.flatMap(outline)) : null;
}

/** The box around everything in an area; for a bed its outline together with its plants. */
export function boundsOfArea(
  all: readonly Drawable[],
  plan: PlanModel,
  area: string,
): Bounds | null {
  const members = new Set(membersOf(plan, area));
  return boundsOf(all.filter((d) => members.has(d.id)));
}

/** The outline as corners; empty for lines and texts. */
export function ringOf(d: Drawable, sides = 28): Point[] {
  if (d.kind === 'polygon') return d.points;
  if (d.kind !== 'circle' && d.kind !== 'ellipse') return [];
  const [rx, ry] = d.kind === 'circle' ? [d.radius, d.radius] : [d.rx, d.ry];
  const turn = d.kind === 'circle' ? 0 : (d.angle * Math.PI) / 180;
  return Array.from({ length: sides }, (_, i) => {
    const t = (i / sides) * 2 * Math.PI;
    const [u, v] = [rx * Math.cos(t), ry * Math.sin(t)];
    return {
      x: d.center.x + u * Math.cos(turn) - v * Math.sin(turn),
      y: d.center.y + u * Math.sin(turn) + v * Math.cos(turn),
    };
  });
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

// --- pointing ------------------------------------------------------------------------

function segmentDistance(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const squared = dx * dx + dy * dy;
  const t = squared ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared : 0;
  const along = Math.min(1, Math.max(0, t));
  return Math.hypot(p.x - a.x - along * dx, p.y - a.y - along * dy);
}

/** How far `p` lies outside the shape, in centimetres; 0 inside. */
function gapTo(shape: Shape, p: Point): number {
  switch (shape.kind) {
    case 'circle':
      return Math.max(0, Math.hypot(p.x - shape.center.x, p.y - shape.center.y) - shape.radius);
    case 'ellipse': {
      const local = turned(p, shape.center, -shape.angle);
      const reach = Math.hypot(
        (local.x - shape.center.x) / shape.rx,
        (local.y - shape.center.y) / shape.ry,
      );
      return Math.max(0, reach - 1) * Math.min(shape.rx, shape.ry);
    }
    case 'text':
      return Infinity;
    default: {
      let inside = false;
      let nearest = Infinity;
      shape.points.forEach((b, i) => {
        const a = shape.points[i ? i - 1 : shape.points.length - 1] ?? b;
        if (i || shape.kind === 'polygon') nearest = Math.min(nearest, segmentDistance(p, a, b));
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
          inside = !inside;
        }
      });
      if (shape.kind === 'polyline') return Math.max(0, nearest - shape.strokeWidth / 2);
      return inside ? 0 : nearest;
    }
  }
}

/** In square centimetres; negative for an outline that runs clockwise, which is one around a hole. */
export function areaOf(ring: Point[]): number {
  let sum = 0;
  ring.forEach((b, i) => {
    const a = ring[i ? i - 1 : ring.length - 1] ?? b;
    sum += a.x * b.y - b.x * a.y;
  });
  return sum / 2;
}

/** Whether `p` lies on the shape. */
export const isOn = (shape: Shape, p: Point): boolean => gapTo(shape, p) === 0;

/**
 * The plant or bed at a point. A plant wins over its bed. Among plants the one whose
 * middle is relatively nearest wins, so a lettuce under a tree's crown can be reached;
 * exact ties and beds go to the topmost.
 */
export function hitTest(
  all: readonly Drawable[],
  x: number,
  y: number,
  tolerance: number,
): string | null {
  const p = { x, y };
  const best = { plant: Infinity, bed: Infinity };
  const hit: { plant: string | null; bed: string | null } = { plant: null, bed: null };
  for (const d of all) {
    if (!d.role) continue;
    const gap = gapTo(d, p);
    if (gap > tolerance) continue;
    let score = gap && 1 + gap;
    if (d.role === 'plant' && !gap) {
      const box = boxAround(outline(d));
      const middle = middleOf(box);
      const size = Math.max(box.maxX - box.minX, box.maxY - box.minY) / 2;
      score = Math.min(1, Math.hypot(x - middle.x, y - middle.y) / size);
    }
    if (score <= best[d.role]) {
      best[d.role] = score;
      hit[d.role] = d.id;
    }
  }
  return hit.plant ?? hit.bed;
}
