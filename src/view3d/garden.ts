/** Turns a plan into a three.js scene graph: the ground with all it carries, and the plants. */
import {
  type BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh as SceneMesh,
  type Material,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three';
import { type Area, isIn } from '../core/areas';
import { type Bounds, boundsOf, type Drawable, type Point } from '../core/geometry';
import { ownFill, type Paint } from '../core/colors';
import { rawsOf } from '../core/plan';
import type { ActivityKind, IsoDate, PlanModel, RawObject } from '../core/types';
import { compostBin } from './compost';
import { drawOpenings, openingsOf } from './facades';
import { clotheBlock } from './foliage';
import { heightOf, plantHeight, surfaceOf } from './heights';
import { lookOf, seasonOf } from './looks';
import { clip, Mesh, mix, shade } from './mesh';
import { buildPlant, type Foliage, foliageOf, PLAIN_FOLIAGE, random, slimmest } from './plants';
import { ccw, ridgeOfGlass, type Roof, roofOf, widened } from './roofs';
import { LEVELS, type Palette, type Style } from './style';
import { BARE, patternOf, type Surface } from './surfaces';

/** The colour somebody has given an object, else ours; a sheer one lets the ground through. */
const own = (c: Palette, given: Paint | null, ours: Color) =>
  given ? mix(c.ground, new Color(given.color), given.opacity) : ours;

/** All surfaces together are no thicker than this, or a crocus would drown in them. */
const FLOOR = 2.4; // cm

export interface Spot {
  /** Middle of the plant on the soil it stands on. */
  x: number;
  y: number;
  z: number;
  /** As drawn: a very slim plant is a little wider than on the plan. */
  radius: number;
  height: number;
}

export interface Layer {
  group: Group;
  /** Who was hit: the ids of an instanced mesh's plants, or one id for a bed. */
  idAt(object: Object3D, instance: number | undefined): string | null;
  dispose(): void;
}

export interface PlantLayer extends Layer {
  /** Whom one can see, be it only as the coloured plate of a plant that is still to come. */
  shown: ReadonlySet<string>;
}

/** What a finger goes through: a glasshouse is there to be looked into, and grass is only grass. */
type Through = 'glass' | 'frame' | 'grass';

interface Put {
  places?: Matrix4[] | undefined;
  /** What the colours of each are multiplied by. */
  tints?: Color[] | undefined;
  isPale?: boolean;
  /** What a finger meets instead: the closed crown of the plain view, not the air between leaves. */
  touch?: BufferGeometry | undefined;
}
/** `isShared`: the geometries belong to somebody else, who also throws them away. */
function layer(style: Style, isShared = false): Layer & {
  put(geometry: BufferGeometry, ids: string[], how?: Put): void;
  putThrough(geometry: BufferGeometry, kind: Through, how?: Pick<Put, 'places' | 'tints'>): void;
} {
  const group = new Group();
  const ids = new Map<Object3D, string[]>();
  const meshOf = (geometry: BufferGeometry, look: Material, places?: Matrix4[], tints: Color[] = []) => {
    if (!places) return new SceneMesh(geometry, look);
    const mesh = new InstancedMesh(geometry, look, places.length);
    places.forEach((place, i) => mesh.setMatrixAt(i, place));
    tints.forEach((tint, i) => mesh.setColorAt(i, tint));
    return mesh;
  };
  const show = (mesh: SceneMesh, whose: string[]) => {
    mesh.customDepthMaterial = style.shadow;
    ids.set(mesh, whose);
    group.add(mesh);
  };
  return {
    group,
    put(geometry, whose, { places, tints, isPale = false, touch } = {}) {
      const mesh = meshOf(geometry, isPale ? style.pale : places ? style.plant : style.solid, places, tints);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (touch) {
        const crown = meshOf(touch, style.plant, places);
        ids.set(crown, whose);
        mesh.raycast = (ray, hits) => crown.raycast(ray, hits);
      }
      show(mesh, whose);
    },
    putThrough(geometry, kind, { places, tints } = {}) {
      const mesh = meshOf(geometry, kind === 'glass' ? style.glass : style.plant, places, tints);
      mesh.castShadow = kind === 'frame';
      mesh.receiveShadow = kind === 'grass';
      mesh.raycast = () => {};
      show(mesh, []);
    },
    idAt: (object, instance) => ids.get(object)?.[instance ?? 0] ?? null,
    dispose() {
      for (const mesh of ids.keys()) {
        if (mesh instanceof InstancedMesh) mesh.dispose();
        if (!isShared && mesh instanceof SceneMesh) mesh.geometry.dispose();
      }
      group.removeFromParent();
    },
  };
}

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

const middleOf = (ring: Point[]): Point => ({
  x: ring.reduce((sum, p) => sum + p.x, 0) / ring.length,
  y: ring.reduce((sum, p) => sum + p.y, 0) / ring.length,
});
const towards = (ring: Point[], share: number): Point[] => {
  const middle = middleOf(ring);
  return ring.map((p) => ({ x: p.x + (middle.x - p.x) * share, y: p.y + (middle.y - p.y) * share }));
};
const closed = (ring: Point[]) => [...ring, ...ring.slice(0, 1)];

// --- buildings -------------------------------------------------------------------------

/** The outline with a corner more wherever it crosses the line where `side` is 0. */
function splitAt(ring: Point[], side: ((p: Point) => number) | null): Point[] {
  if (!side) return ring;
  return ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const [da, db] = [side(a), side(b)];
    if (da * db >= 0) return [a];
    const t = da / (da - db);
    return [a, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }];
  });
}

/** An upright surface along an outline, from one height to another. */
function wallsOf(m: Mesh, ring: Point[], from: (p: Point) => number, to: (p: Point) => number, color: Color): void {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    m.quad([a.x, a.y, from(a)], [b.x, b.y, from(b)], [b.x, b.y, to(b)], [a.x, a.y, to(a)], color);
  });
}

/** What a part of a building is made of, and its colour. */
interface Skin {
  color: Color;
  surface: Surface;
}
const BOARDS: Surface = { kind: 'boards' };
const CLADDING: Surface = { kind: 'boards', isUpright: true };
const EARTH: Surface = { kind: 'earth' };
/** The desktop's pattern for every new house is roof tiles, which do not lie on a flat roof. */
const flatRoof = (chosen: Surface): Surface => (chosen === BARE ? { kind: 'plaster' } : chosen);

function building(c: Palette, m: Mesh, ring: Point[], top: number, roof: Roof | null, walls: Skin, tiles: Skin): void {
  if (!roof) {
    m.paint(walls.surface, () => m.prism(ring, 0, top, walls.color, tiles.color));
    return;
  }
  const under = (p: Point) => roof.top(p) - roof.slab;
  m.paint(walls.surface, () => wallsOf(m, splitAt(ccw(ring), roof.side), () => 0, roof.wallTop, walls.color));
  for (const face of roof.faces) {
    const eave = face.reduce((low, p) => (roof.top(p) < roof.top(low) - 0.01 ? p : low), face[0] ?? { x: 0, y: 0 });
    m.paint({ ...tiles.surface, from: [eave.x, eave.y, roof.top(eave)] }, () => m.cap(face, roof.top, tiles.color));
    m.cap(face, under, c.timber);
  }
  wallsOf(m, splitAt(roof.outline, roof.side), under, roof.top, roof.style === 'flat' ? c.stone : c.timber);
}

const RIDGE_TILE = 38; // cm, its length
const GUTTER = 5.5; // cm, half its width

/** Tiles over every edge where two planes of a roof meet. */
export function ridgeTiles(m: Mesh, roof: Roof, color: Color): void {
  const nameOf = ({ x, y }: Point) => `${Math.round(x)} ${Math.round(y)}`;
  const edges = new Map<string, { a: Point; b: Point; planes: number }>();
  for (const face of roof.faces) {
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length] ?? a;
      const key = [nameOf(a), nameOf(b)].sort().join();
      edges.set(key, { a, b, planes: (edges.get(key)?.planes ?? 0) + 1 });
    });
  }
  for (const { a, b, planes } of edges.values()) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (planes < 2 || length < 20) continue;
    const count = Math.max(1, Math.round(length / RIDGE_TILE));
    const at = (t: number): readonly [number, number, number] => {
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      return [p.x, p.y, roof.top(p) - 4];
    };
    // Each a little wider at one end, where it lies over the next.
    for (let i = 0; i < count; i += 1) m.limb(at(i / count), at((i + 1) / count), 8.5, 6.8, shade(color, i % 2 ? 0.9 : 0.96), 8);
  }
}

/** Gutters along the level lower edges of a pitched roof, each with a pipe down the nearest corner. */
export function gutters(c: Palette, m: Mesh, ring: Point[], roof: Roof): void {
  const corners = widened(ccw(ring), 6);
  const nearest = (p: Point) => corners.reduce((best, q) => (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? q : best));
  roof.outline.forEach((a, i) => {
    const b = roof.outline[(i + 1) % roof.outline.length] ?? a;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const [u, v] = [(b.x - a.x) / (length || 1), (b.y - a.y) / (length || 1)];
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const inside = { x: middle.x - v * 5, y: middle.y + u * 5 };
    const edge = roof.top(a);
    const isLevel = [b, middle].every((p) => Math.abs(edge - roof.top(p)) < 1); // a gable's ends are, its middle is not
    if (length < 100 || !isLevel || roof.top(inside) < edge + 0.2) return;
    const z = edge - roof.slab * 0.5;
    const out = (p: Point): Point => ({ x: p.x + v * GUTTER, y: p.y - u * GUTTER });
    const [from, to] = [out(a), out(b)];
    m.limb([from.x, from.y, z], [to.x, to.y, z], GUTTER, GUTTER, c.metal, 8);
    m.band([from, to], GUTTER * 1.5, z + GUTTER, z + GUTTER, shade(c.metal, 0.45));
    const wall = nearest(a);
    const start = { x: from.x + u * 12, y: from.y + v * 12 };
    const bend = roof.wallTop(wall) - 12;
    if (bend < 60) return;
    m.limb([start.x, start.y, z], [wall.x, wall.y, bend], 3.6, 3.6, c.metal, 6);
    m.limb([wall.x, wall.y, bend + 1], [wall.x, wall.y, 0], 3.6, 3.6, c.metal, 6);
  });
}

const PANE = 60; // cm between two bars, as on the desktop
const BAR = 2.4; // cm, half its thickness

/** Glass on a low kerb between thin bars: what grows inside is what one wants to see. */
function glasshouse(c: Palette, frame: Mesh, glass: Mesh, outline: Point[], top: number, drawn: Point[] | null, tint: Color): void {
  const ring = ccw(outline);
  const [from, to] = ridgeOfGlass(ring, drawn);
  if (!from || !to || ring.length < 3) return;
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const [u, v] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const along = (p: Point) => (p.x - from.x) * u + (p.y - from.y) * v;
  const side = (p: Point) => (p.y - from.y) * u - (p.x - from.x) * v;
  const widest = Math.max(1, ...ring.map((p) => Math.abs(side(p))));
  const kerb = Math.min(12, top * 0.1);
  const eave = Math.max(kerb + 10, top * 0.7);
  const height = (p: Point) => top - ((top - eave) * Math.abs(side(p))) / widest;
  const walls = splitAt(ring, side);

  wallsOf(glass, walls, () => kerb, height, tint);
  for (const face of [clip(ring, side), clip(ring, (p) => -side(p))]) glass.cap(face, height, tint);

  const bar = (a: Point, za: number, b: Point, zb: number) => frame.limb([a.x, a.y, za], [b.x, b.y, zb], BAR, BAR, c.metal, 4);
  frame.band(closed(ring), 8, 0, kerb, c.stone);
  walls.forEach((a, i) => {
    const b = walls[(i + 1) % walls.length] ?? a;
    bar(a, height(a), b, height(b));
    if (Math.abs(side(a)) > 1) bar(a, kerb, a, height(a));
  });
  const ends = walls.filter((p) => Math.abs(side(p)) < 0.5).sort((a, b) => along(a) - along(b));
  const [first, last] = [ends[0], ends.at(-1)];
  if (!first || !last) return;
  bar(first, top, last, top);
  const run = along(last) - along(first);
  const panes = Math.min(20, Math.max(2, Math.round(run / PANE)));
  for (let i = 1; i < panes; i += 1) {
    const s = along(first) + (run * i) / panes;
    const ridge = { x: from.x + u * s, y: from.y + v * s };
    // Where this bar's line meets the walls, farthest out on either side.
    const feet = splitAt(ring, (p) => along(p) - s).filter((p) => Math.abs(along(p) - s) < 0.5);
    for (const sign of [1, -1]) {
      const foot = feet.reduce<Point | null>((best, p) => (sign * side(p) > (best ? sign * side(best) : 1) ? p : best), null);
      if (!foot) continue;
      bar(foot, kerb, foot, height(foot));
      bar(foot, height(foot), ridge, top);
    }
  }
}

/** A low box with a pane as its lid. */
function coldFrame(c: Palette, frame: Mesh, glass: Mesh, ring: Point[], top: number, tint: Color): void {
  frame.band(closed(ring), 4, 0, top, c.wood);
  glass.cap(ring, () => top, tint);
}

// --- fences and furniture ----------------------------------------------------------------

function along(points: Point[], step: number): Point[] {
  return points.slice(1).flatMap((b, i) => {
    const a = points[i] ?? b;
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
    return Array.from({ length: n + (i === points.length - 2 ? 1 : 0) }, (_, k) => ({
      x: a.x + ((b.x - a.x) * k) / n,
      y: a.y + ((b.y - a.y) * k) / n,
    }));
  });
}
const post = (m: Mesh, p: Point, r: number, top: number, color: Color) => m.limb([p.x, p.y, 0], [p.x, p.y, top], r, r, color, 4);

function fence(c: Palette, m: Mesh, points: Point[], top: number, style: string, given: Paint | null): void {
  if (style === 'STONE_WALL') return m.paint({ kind: 'masonry' }, () => m.band(points, 18, 0, top, own(c, given, c.stone)));
  if (style === 'BOARD_FENCE') return m.paint({ kind: 'boards', isUpright: true }, () => m.band(points, 5, 4, top, own(c, given, c.wood)));
  const isWood = style === 'WOODEN_FENCE' || style === '';
  const color = own(c, given, isWood ? c.wood : c.metal);
  for (const p of along(points, 150)) post(m, p, isWood ? 4 : 2.5, top, color);
  for (const z of [0.28, 0.82]) m.band(points, 3, top * z - 3, top * z + 3, color);
  for (const p of along(points, isWood ? 16 : 24)) post(m, p, isWood ? 2.6 : 0.8, top * 0.95, color);
}

function hedge(c: Palette, m: Mesh, points: Point[], width: number, top: number, green: Color): void {
  const step = Math.max(width * 0.7, 35);
  along(points, step).forEach((p, i) => {
    const color = mix(green, c.lawn, (i % 3) * 0.14);
    m.ball([p.x, p.y, top * 0.48], Math.max(width / 2, step * 0.72), top * 0.52, color, { fine: true, lumps: 0.05, seed: i });
  });
}

interface HedgeBlock {
  ring: Point[];
  top: number;
  green: Color;
}
/** One block for each straight piece of a hedge, long enough to reach into its neighbours. */
function blocksOf(points: Point[], width: number): Point[][] {
  return points.slice(1).flatMap((b, i) => {
    const a = points[i] ?? b;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1) return [];
    const [x, y] = [((b.x - a.x) / length) * (width / 2), ((b.y - a.y) / length) * (width / 2)];
    const [from, to] = [i ? 0.8 : 0, i < points.length - 2 ? 0.8 : 0];
    const corner = (p: Point, along: number, side: number) => ({ x: p.x + x * along - y * side, y: p.y + y * along + x * side });
    return [[corner(a, -from, -1), corner(b, to, -1), corner(b, to, 1), corner(a, -from, 1)]];
  });
}
/** Hedges with leaves, all of them in one model. */
function clippedHedges(blocks: HedgeBlock[], most: number): Mesh {
  const m = new Mesh(true);
  const areaOf = ({ ring, top }: HedgeBlock) =>
    closed(ring).slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - (ring[i]?.x ?? 0), b.y - (ring[i]?.y ?? 0)) * (top + 25), 0);
  const area = blocks.reduce((sum, block) => sum + areaOf(block), 0);
  const leaves = Math.min(most, area / 15);
  const leaf = Math.sqrt((5.3 * area) / leaves); // so that they cover it, however many there are
  const rand = random(3);
  for (const block of blocks) {
    const { ring, top, green } = block;
    const tones = { dark: shade(green, 0.6), green, light: shade(green, 1.5), bark: green };
    clotheBlock({ ...tones, m, rand, leaf, leaves: (leaves * areaOf(block)) / area }, ring, 0, top);
  }
  return m;
}

const isInside = (ring: Point[], { x, y }: Point): boolean =>
  ring.reduce((is, a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    return a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x ? !is : is;
  }, false);
const distanceTo = (line: Point[], p: Point): number =>
  Math.min(...line.slice(1).map((b, i) => {
    const a = line[i] ?? b;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  }));

/** Tufts of grass wherever nothing else covers the ground, in the colour of what they stand on. */
function grassOf(plan: PlanModel, shapes: Drawable[], c: Palette, most: number): { tuft: Mesh; places: Matrix4[]; tints: Color[] }[] {
  const { width, height } = plan.canvas;
  const wanted = (width * height) / 110;
  const count = Math.min(most, wanted);
  const size = Math.min(1.8, Math.sqrt(wanted / count));
  /** What lies on the ground, and the colour of the grass on it, if any grows there. */
  const covers = shapes.flatMap((d): { box: Bounds; holds: (p: Point) => boolean; green: Color | null }[] => {
    const box = boundsOf([d]);
    if (d.kind === 'text' || d.role === 'plant' || !box) return [];
    if (d.kind !== 'polyline') {
      const ring = ringOf(d);
      return [{ box, holds: (p) => isInside(ring, p), green: d.category === 'lawn' ? own(c, d.fill, c.lawn) : null }];
    }
    if (d.strokeWidth <= 10 && d.category !== 'hedge') return []; // a fence stands in the grass
    const reach = Math.max(d.strokeWidth, d.category === 'hedge' ? 50 : 0) / 2 + 3;
    const wide = { minX: box.minX - reach, minY: box.minY - reach, maxX: box.maxX + reach, maxY: box.maxY + reach };
    return [{ box: wide, holds: (p) => distanceTo(d.points, p) < reach, green: null }];
  });
  const rand = random(5);
  const kinds = [0, 1, 2].map((k) => {
    const tuft = new Mesh(true);
    for (let b = 0; b < 6; b += 1) {
      const angle = b * 2.4 + k;
      const [x, y] = [Math.cos(angle), Math.sin(angle)];
      const foot = 4 * rand();
      tuft.card([x * foot, y * foot, 0], [x * 0.6, y * 0.6, 1], [x * 0.15, y * 0.15, 0.98], 6 + 3.5 * rand(), 1.6, new Color(0.96, 1, 0.8), 0.78 + 0.5 * rand());
    }
    return { tuft, places: [] as Matrix4[], tints: [] as Color[] };
  });
  const up = new Vector3(0, 0, 1);
  for (let i = 0; i < count; i += 1) {
    const at = { x: rand() * width, y: rand() * height };
    let green: Color | null = c.ground;
    for (const { box, holds, green: next } of covers) {
      if (at.x < box.minX || at.x > box.maxX || at.y < box.minY || at.y > box.maxY || !holds(at)) continue;
      green = next;
      if (!green) break;
    }
    if (!green) continue;
    const s = size * (0.7 + 0.6 * rand());
    const kind = kinds[i % 3];
    kind?.places.push(new Matrix4().compose(new Vector3(at.x, at.y, 1), new Quaternion().setFromAxisAngle(up, rand() * 2 * Math.PI), new Vector3(s, s, s)));
    kind?.tints.push(green);
  }
  return kinds;
}

const FRAMES = new Set(['PERGOLA', 'SWING', 'TRELLIS']);
const TABLES = new Set(['TABLE_RECTANGULAR', 'TABLE_ROUND', 'PICNIC_TABLE', 'TRAMPOLINE', 'BENCH', 'CHAIR']);

function furniture(c: Palette, m: Mesh, d: Drawable, ring: Point[], top: number, color: Color): void {
  const middle = middleOf(ring);
  const inner = towards(ring, 0.12);
  const corners = ring.length > 8 ? inner.filter((_, i) => i % 7 === 0) : inner;
  if (FRAMES.has(d.objectType)) {
    const wood = own(c, d.fill, c.wood);
    for (const p of corners) post(m, p, 5, top, wood);
    m.band(closed(inner), 8, top - 10, top, wood);
    const [p1, p2, p3, p4] = inner;
    if (d.objectType === 'PERGOLA' && p1 && p2 && p3 && p4 && inner.length === 4) {
      for (let i = 1; i < 7; i += 1) {
        const t = i / 7;
        const at = (p: Point, q: Point) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        m.band([at(p1, p2), at(p4, p3)], 6, top, top + 6, wood);
      }
    }
    return;
  }
  if (TABLES.has(d.objectType)) {
    const isSeat = d.objectType === 'BENCH' || d.objectType === 'CHAIR';
    const plate = isSeat ? top * 0.55 : top;
    for (const p of corners) post(m, p, 3, plate, shade(color, 0.85));
    m.prism(ring, plate - 5, plate, color);
    // The back of a seat stands on its first long side.
    if (isSeat && ring.length === 4) m.band(ring.slice(2, 4), 4, plate, top, color);
    return;
  }
  if (d.objectType === 'PARASOL') {
    const r = Math.max(...ring.map((p) => Math.hypot(p.x - middle.x, p.y - middle.y)));
    post(m, middle, 3, top, c.wood);
    m.skirt([middle.x, middle.y, top], r, top * 0.16, own(c, d.fill, new Color('#ecd9b4')), 10);
    return;
  }
  if (d.objectType === 'COMPOST_BIN') return compostBin(c, m, ring, top, own(c, d.fill, c.wood));
  if (d.objectType === 'GARDEN_LIGHT') {
    post(m, middle, 3, top * 0.85, c.metal);
    m.bead([middle.x, middle.y, top * 0.9], 9, new Color('#f7e7b0'));
    return;
  }
  m.prism(ring, 0, top, color, shade(color, 1.05));
}

// --- the ground --------------------------------------------------------------------------

/**
 * Surfaces lie on top of one another in the order of the plan, but only where they meet: with a
 * level for each of them they would be too thin to be told apart from afar, and flicker.
 */
export function levelsOf(surfaces: Drawable[]): Map<string, number> {
  const laid: { box: Bounds; level: number }[] = [];
  for (const d of surfaces) {
    const box = boundsOf([d]);
    const below = laid.filter(({ box: b }) => b.minX < box.maxX && b.maxX > box.minX && b.minY < box.maxY && b.maxY > box.minY);
    laid.push({ box, level: 1 + Math.max(0, ...below.map(({ level }) => level)) });
  }
  return new Map(surfaces.map((d, i) => [d.id, laid[i]?.level ?? 1]));
}

/** What does not change with the months. Beds are meshes of their own, so they can be hit. */
export function buildGround(plan: PlanModel, shapes: Drawable[], day: IsoDate, style: Style = LEVELS[0]): Layer {
  const c = style.colors;
  const out = layer(style);
  const raws = rawsOf(plan);
  const m = new Mesh(false, style.isFine);
  const [glass, frame] = [new Mesh(), new Mesh(style.isFine)];
  const hedges: HedgeBlock[] = [];
  const ridgeOf = (raw: RawObject): Point[] | null => {
    const ridge = shapes.find((s) => s.id === raw.metadata?.ridge_item_id);
    return ridge?.kind === 'polyline' && ridge.objectType === 'ROOF_RIDGE' ? ridge.points : null;
  };
  const { width, height } = plan.canvas;
  m.prism([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }], -14, 0, shade(c.ground, 0.92), c.ground);
  /** The pattern somebody chose for an object, and the colour it has by itself: not on the lowest level. */
  const skinOf = (d: Drawable, raw: RawObject, color: Color): Skin => {
    const look = style.isFine ? patternOf(raw) : undefined;
    const paint = d.kind === 'polyline' ? d.line : d.fill;
    if (!look) return { color: own(c, paint, color), surface: BARE };
    const [kind, tone] = look;
    const turn = (d.turn * Math.PI) / 180;
    return { color: own(c, paint, c[tone]), surface: { kind, turn, isUpright: raw.path_fence_style === 'WOODEN_BOARDWALK' } };
  };
  const levels = levelsOf(shapes.filter((d) => d.kind !== 'text' && d.role !== 'plant' && !heightOf(raws.get(d.id) ?? {}, day)));
  const step = Math.min(0.6, FLOOR / Math.max(1, ...levels.values()));
  for (const d of shapes) {
    if (d.kind === 'text' || d.role === 'plant') continue;
    const raw = raws.get(d.id) ?? {};
    const top = heightOf(raw, day) ?? 0;
    const kind = typeof raw.path_fence_style === 'string' ? raw.path_fence_style : '';
    const floor = (levels.get(d.id) ?? 1) * step;
    if (d.kind === 'polyline') {
      if (d.objectType === 'ROOF_RIDGE' || d.objectType === 'STRING_LIGHTS') continue;
      if (d.category === 'hedge') {
        const [width, green] = [Math.max(d.strokeWidth, 50), own(c, d.line, c.hedge)];
        if (style.isFine) hedges.push(...blocksOf(d.points, width).map((ring) => ({ ring, top: top || 150, green })));
        else hedge(c, m, d.points, width, top || 150, green);
      } else if (d.objectType === 'FENCE' || d.objectType === 'WALL') {
        fence(c, m, d.points, top, d.objectType === 'WALL' ? 'STONE_WALL' : kind, d.line);
      } else if (kind === 'STEPPING_STONES') {
        const { color, surface } = skinOf(d, raw, c.stone);
        for (const p of along(d.points, d.strokeWidth * 1.35)) {
          m.paint(surface, () => m.prism(ringOf({ ...d, kind: 'circle', center: p, radius: d.strokeWidth / 2 }, 7), 0, floor + 0.5, color));
        }
      } else {
        const { color, surface } = skinOf(d, raw, kind === 'WOODEN_BOARDWALK' ? c.wood : c.paved);
        m.paint(surface, () => m.band(d.points, Math.max(d.strokeWidth, 3), 0, floor, color));
      }
      continue;
    }
    const ring = ringOf(d);
    if (ring.length < 3) continue;
    if (d.role === 'bed') {
      const bed = new Mesh(false, style.isFine);
      const soil = surfaceOf(raw, day);
      if (d.objectType === 'TRELLIS') furniture(c, bed, d, ring, top, c.wood);
      else if (d.objectType === 'POND_POOL') {
        bed.prism(ring, 0, soil + floor, c.stone, own(c, d.fill, c.water));
      } else if (top > 0) {
        // The colour is that of the box; earth stays earth.
        const rim = own(c, d.fill, c.rim);
        const inside = soil - (soil === top ? 2 : 0);
        const chosen = skinOf(d, raw, rim).surface;
        const box = d.objectType === 'RAISED_BED' && chosen === BARE ? BOARDS : chosen.kind === 'earth' ? BARE : chosen;
        bed.paint(box, () => {
          wallsOf(bed, ring, () => 0, () => inside, rim);
          bed.band(closed(ring), Math.min(6, top / 4), 0, top, rim);
        });
        bed.paint(EARTH, () => bed.cap(ring, () => inside, c.soil));
      } else {
        const { color, surface } = skinOf(d, raw, c.bed);
        bed.paint(surface, () => bed.prism(ring, 0, floor, shade(color, 0.9), color));
      }
      out.put(bed.geometry(), [d.id]);
      continue;
    }
    switch (d.category) {
      case 'house': {
        const isHouse = d.objectType === 'HOUSE';
        const roof = roofOf({ kind: d.objectType, raw, ring, turn: d.turn, ridge: ridgeOf(raw), height: top });
        const isFlat = roof?.style === 'flat';
        // As on the desktop: a house's colour is its roof seen from above, a shed's that of its walls.
        const covering = isHouse ? c.roof : style.isFine ? c.shingle : shade(c.roof, 0.92);
        const tiles = isFlat ? shade(c.stone, 1.04) : covering;
        const roofing: Surface = isFlat ? flatRoof(skinOf(d, raw, tiles).surface) : { kind: isHouse ? 'tiles' : 'shingles' };
        const walls: Skin = isHouse ? { color: c.house, surface: { kind: 'plaster' } } : { color: own(c, d.fill, c.wood), surface: CLADDING };
        const color = isHouse || isFlat ? own(c, d.fill, tiles) : tiles;
        building(c, m, ring, top, roof, walls, { color, surface: roofing });
        if (!style.isFine || !roof) break;
        drawOpenings(c, m, openingsOf(d.objectType, ring, d.turn, roof, shapes));
        if (isFlat) break;
        ridgeTiles(m, roof, color);
        if (d.objectType !== 'TOOL_SHED') gutters(c, m, ring, roof);
        break;
      }
      case 'glass':
        if (d.objectType === 'GREENHOUSE') glasshouse(c, frame, glass, ring, top, ridgeOf(raw), own(c, d.fill, c.glass));
        else coldFrame(c, frame, glass, ring, top, own(c, d.fill, c.glass));
        break;
      case 'hedge': {
        const green = own(c, d.fill, c.hedge);
        if (style.isFine) {
          hedges.push({ ring, top, green });
          break;
        }
        m.prism(towards(ring, 0.02), 0, top * 0.94, green, shade(green, 1.05));
        hedge(c, m, closed(towards(ring, 0.12)), 60, top, green);
        break;
      }
      default: {
        const isWater = d.category === 'water';
        const { color, surface } = skinOf(d, raw, c[d.category as keyof Palette] ?? c.furniture);
        m.paint(surface, () => {
          if (top) furniture(c, m, d, ring, top, isWater ? own(c, d.fill, c.stone) : color);
          else m.prism(ring, 0, floor, color);
        });
        if (top && isWater) m.prism(towards(ring, 0.12), top, top + 0.6, c.water);
      }
    }
  }
  out.put(m.geometry(), []);
  if (hedges.length) out.put(clippedHedges(hedges, style.leaves / 16).geometry(), [], { places: [new Matrix4()] });
  if (style.isFine) for (const { tuft, ...how } of grassOf(plan, shapes, c, style.tufts)) out.putThrough(tuft.geometry(), 'grass', how);
  if (frame.triangles) out.putThrough(frame.geometry(), 'frame');
  if (glass.triangles) out.putThrough(glass.geometry(), 'glass');
  return out;
}

// --- the plants ----------------------------------------------------------------------------

export interface PlantOptions {
  day: IsoDate;
  highlights: Map<string, ActivityKind[]>;
  absent: ReadonlySet<string>;
  /** Only the plants in it: a tree in front of a bed would be in the way. */
  area: Area;
  colorOf(kind: ActivityKind): Color;
  style?: Style;
  /** Where the models come from, if they are to be used again. */
  nursery?: Nursery;
}

const RING = 40; // cm: a wider mark is only a ring
/** What a plant with work to do stands on, made for a radius of 1. */
function markOf(color: Color, isRing: boolean, isFine: boolean): Mesh {
  const m = new Mesh(isFine);
  if (!isRing) {
    m.plate([0, 0, 0], 1, color, { sides: 20 });
    return m;
  }
  const high = 9; // cm, so it is seen in the grass; lower in a bed
  const at = (i: number, r: number, z: number) => [r * Math.cos((i / 48) * 2 * Math.PI), r * Math.sin((i / 48) * 2 * Math.PI), z] as const;
  for (let i = 0; i < 48; i += 1) {
    m.quad(at(i, 0.9, high), at(i, 1, high), at(i + 1, 1, high), at(i + 1, 0.9, high), color);
    for (const r of [0.9, 1]) m.quad(at(i, r, 0), at(i + 1, r, 0), at(i + 1, r, high), at(i, r, high), shade(color, 0.85));
  }
  return m;
}

/** Grown models outlive the garden they were made for: most trees look the same next month. */
export class Nursery {
  private readonly models = new Map<string, { geometry: BufferGeometry; age: number }>();

  get(key: string, build: () => Mesh): BufferGeometry {
    const model = this.models.get(key) ?? { geometry: build().geometry(), age: 0 };
    model.age = 0;
    this.models.set(key, model);
    return model.geometry;
  }
  /** After a garden is shown: throws away what neither it nor the one before has needed. */
  tidy(oldest = 1): void {
    for (const [key, model] of this.models) {
      if (model.age > oldest) {
        model.geometry.dispose();
        this.models.delete(key);
      }
      model.age += 1;
    }
  }
  dispose(): void {
    this.tidy(-1);
  }
}

/** Where every plant stands and how big it is. */
export function spotsOf(plan: PlanModel, shapes: Drawable[], day: IsoDate): Map<string, Spot> {
  const raws = rawsOf(plan);
  const spots = new Map<string, Spot>();
  for (const d of shapes) {
    const plant = plan.plantById.get(d.id);
    const raw = raws.get(d.id);
    if (!plant || !raw || d.role !== 'plant' || d.kind === 'text') continue;
    const ring = d.kind === 'circle' ? [d.center] : d.kind === 'ellipse' ? [d.center] : d.points;
    const middle = middleOf(ring);
    const radius =
      d.kind === 'circle' ? d.radius
      : d.kind === 'ellipse' ? Math.sqrt(d.rx * d.ry)
      : Math.max(...ring.map((p) => Math.hypot(p.x - middle.x, p.y - middle.y)));
    const height = plantHeight(raw, day);
    const widest = Math.max(radius, 2, height / slimmest(lookOf(raw, plant)));
    spots.set(d.id, { ...middle, z: surfaceOf(raws.get(plant.bedId ?? ''), day), radius: widest, height });
  }
  return spots;
}

/** Heights and weights in steps, so that a whole row of carrots shares one model. */
const stepped = (value: number, base: number) => base ** Math.round(Math.log(value) / Math.log(base));

/**
 * All plants, one model for each kind. It pauses after every model, because trees with
 * leaves take a while: whoever calls it decides when to go on.
 */
export function* growPlants(plan: PlanModel, spots: Map<string, Spot>, options: PlantOptions): Generator<void, PlantLayer> {
  const { day, highlights, absent, area, colorOf, style = LEVELS[0], nursery } = options;
  const out = layer(style, Boolean(nursery));
  const raws = rawsOf(plan);
  const shown = new Set<string>();
  type Kind = { build: (foliage?: Foliage) => Mesh; foliage: Foliage; isPale: boolean; ids: string[]; places: Matrix4[]; tints: Color[] };
  const kinds = new Map<string, Kind>();
  const marks = new Map<string, { work: ActivityKind; isRing: boolean; places: Matrix4[] }>();
  const up = new Vector3(0, 0, 1);
  let leaves = 0;
  [...spots].forEach(([id, spot], index) => {
    const plant = plan.plantById.get(id);
    const raw = raws.get(id);
    if (!plant || !raw) return;
    const tint = ownFill(raw)?.color;
    const look = { ...lookOf(raw, plant), ...(tint && { tint }) };
    const foliage = style.isFine ? foliageOf(look, stepped(spot.radius, 1.5)) : PLAIN_FOLIAGE;
    // Also of those that are not shown now, or a tree would change with its neighbours.
    leaves += foliage.leaves;
    if (!isIn(area, plant)) return;
    const [work] = highlights.get(id) ?? [];
    if (work) {
      // A coloured plate under the plant, seen from every side; around a big one in the grass a ring.
      const r = Math.max(spot.radius * 1.3, 7);
      const flat = new Matrix4().compose(new Vector3(spot.x, spot.y, spot.z + FLOOR + 0.4 + (index % 9) * 0.06), new Quaternion(), new Vector3(r, r, plant.bedId ? 0.3 : 1));
      const isRing = style.isFine && r > RING;
      const mark = marks.get(`${work}|${isRing}`) ?? { work, isRing, places: [] };
      marks.set(`${work}|${isRing}`, mark);
      mark.places.push(flat);
    }
    if (work || !absent.has(id)) shown.add(id);
    if (absent.has(id)) return;
    const season = seasonOf(look, plant, plan, day);
    const { radius } = spot;
    const h = stepped(spot.height / radius, 1.2);
    const rough = {
      leaves: Math.round(season.leaves * 4) / 4,
      autumn: Math.round(season.autumn * 2) / 2,
      bloom: season.bloom > 0.35 ? 1 : 0,
      ripe: season.ripe > 0.35 ? 1 : 0,
    };
    const isPale = !style.isFine && highlights.size > 0 && !work;
    const rand = random(index * 31 + Math.round(spot.x) * 7 + Math.round(spot.y));
    const variant = look.form === 'canopy' ? index % 2 : 0;
    const key = [raw.plant_species, raw.plant_category, plant.objectType, h, Object.values(rough), isPale, variant, tint, foliage.leaf].join('|');
    const kind = kinds.get(key) ?? { build: (of) => buildPlant(look, rough, h, variant, of), foliage, isPale, ids: [], places: [], tints: [] };
    kinds.set(key, kind);
    kind.ids.push(id);
    // A fan of leek or a sunflower's face keeps its side; the rest is turned at random.
    const turn = look.form === 'flower' ? (rand() - 0.5) * 0.7 : rand() * 2 * Math.PI;
    const size = new Vector3(radius, radius, spot.height / h);
    kind.places.push(new Matrix4().compose(new Vector3(spot.x, spot.y, spot.z), new Quaternion().setFromAxisAngle(up, turn), size));
    if (style.isFine) kind.tints.push(new Color().setScalar(0.92 + 0.16 * rand()));
  });
  const share = Math.min(style.lush, style.leaves / Math.max(1, leaves));
  let isDone = false;
  try {
    for (const [key, { build, foliage, isPale, ids, places, tints }] of kinds) {
      const model = (name: string, of?: Foliage) => (nursery ? nursery.get(name, () => build(of)) : build(of).geometry());
      if (style.isFine) {
        const fitted = { leaves: foliage.leaves * share, leaf: foliage.leaf / Math.sqrt(share) };
        out.put(model(`${key}|${share.toFixed(2)}`, fitted), ids, { places, tints, touch: model(key) });
      } else out.put(model(key), ids, { places, isPale });
      yield;
    }
    for (const [key, { work, isRing, places }] of marks) {
      const build = () => markOf(colorOf(work), isRing, style.isFine);
      const name = `mark|${key}|${style.isFine}`;
      out.put(nursery ? nursery.get(name, build) : build().geometry(), [], { places });
    }
    isDone = true;
  } finally {
    if (!isDone) out.dispose();
  }
  return { ...out, shown };
}

export function buildPlants(plan: PlanModel, spots: Map<string, Spot>, options: PlantOptions): PlantLayer {
  const steps = growPlants(plan, spots, options);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
