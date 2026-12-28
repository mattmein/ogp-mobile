/** Turns a plan into a three.js scene graph: the ground with all it carries, and the plants. */
import {
  type BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh as SceneMesh,
  MeshDepthMaterial,
  MeshLambertMaterial,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three';
import { type Bounds, boundsOf, type Drawable, type Point } from '../core/geometry';
import { ownFill, type Paint } from '../core/colors';
import type { ActivityKind, IsoDate, PlanModel, RawObject } from '../core/types';
import { heightOf, plantHeight, surfaceOf } from './heights';
import { lookOf, seasonOf } from './looks';
import { clip, Mesh, mix, shade } from './mesh';
import { buildPlant, random, slimmest } from './plants';
import { ccw, ridgeOfGlass, type Roof, roofOf } from './roofs';

const paint = (hex: string) => new Color(hex);
/** The colour somebody has given an object, else ours; a sheer one lets the ground through. */
const own = (given: Paint | null, ours: Color) => (given ? mix(COLORS.ground, paint(given.color), given.opacity) : ours);
const COLORS = {
  ground: paint('#dfe8cd'), lawn: paint('#cbdcae'), bed: paint('#a98a6c'), soil: paint('#97795d'), rim: paint('#cdb08a'),
  paved: paint('#ddd6c8'), water: paint('#a6cedb'), house: paint('#efe3d0'), roof: paint('#cb9179'), glass: paint('#d3e8ea'),
  wood: paint('#cdb08a'), hedge: paint('#94b684'), furniture: paint('#d8ccb8'), line: paint('#c9b69a'), stone: paint('#cfc8ba'),
  metal: paint('#a9b0ac'), timber: paint('#a98d6e'),
};

/** One light and flat material for everything; the colours are in the corners. */
const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide });
/** For ground and buildings: a wall seen edge-on would otherwise glint through the roof above it. */
const solid = new MeshLambertMaterial({
  vertexColors: true, flatShading: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1,
});
/** The same, washed out: plants with nothing to do while others have. */
const pale = new MeshLambertMaterial({
  vertexColors: true, flatShading: true, side: DoubleSide, color: 0xdadada, emissive: 0xdfe8cd, emissiveIntensity: 0.2,
});

/** Clear enough to see what grows behind two panes and a roof. */
const glazing = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide, transparent: true, opacity: 0.2, depthWrite: false });

/** All surfaces together are no thicker than this, or a crocus would drown in them. */
const FLOOR = 2.4; // cm

/** Steep walls would shade themselves in stripes without the offset. */
const shadow = new MeshDepthMaterial({ polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 6 });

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

/** What a finger goes through: a glasshouse is there to be looked into. */
type Through = 'glass' | 'frame';

function layer(): Layer & {
  put(geometry: BufferGeometry, ids: string[], places?: Matrix4[], isPale?: boolean): void;
  putThrough(geometry: BufferGeometry, kind: Through): void;
} {
  const group = new Group();
  const ids = new Map<Object3D, string[]>();
  return {
    group,
    put(geometry, own, places, isPale = false) {
      const look = isPale ? pale : places ? material : solid;
      const mesh = places ? new InstancedMesh(geometry, look, places.length) : new SceneMesh(geometry, look);
      if (places && mesh instanceof InstancedMesh) places.forEach((place, i) => mesh.setMatrixAt(i, place));
      mesh.castShadow = true;
      mesh.customDepthMaterial = shadow;
      mesh.receiveShadow = true;
      ids.set(mesh, own);
      group.add(mesh);
    },
    putThrough(geometry, kind) {
      const mesh = new SceneMesh(geometry, kind === 'glass' ? glazing : material);
      mesh.castShadow = kind === 'frame';
      mesh.customDepthMaterial = shadow;
      mesh.raycast = () => {};
      ids.set(mesh, []);
      group.add(mesh);
    },
    idAt: (object, instance) => ids.get(object)?.[instance ?? 0] ?? null,
    dispose() {
      for (const mesh of ids.keys()) {
        if (mesh instanceof InstancedMesh) mesh.dispose();
        if (mesh instanceof SceneMesh) mesh.geometry.dispose();
      }
      group.removeFromParent();
    },
  };
}

export function rawsOf(plan: PlanModel): Map<string, RawObject> {
  const all = new Map<string, RawObject>();
  const walk = (raw: RawObject) => {
    if (raw.item_id && !all.has(raw.item_id)) all.set(raw.item_id, raw);
    raw.children?.forEach(walk);
  };
  plan.objects.forEach(walk);
  return all;
}

/** The outline of a surface; a round one as a polygon. */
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

function building(m: Mesh, ring: Point[], top: number, roof: Roof | null, walls: Color, tiles: Color): void {
  if (!roof) {
    m.prism(ring, 0, top, walls, tiles);
    return;
  }
  const under = (p: Point) => roof.top(p) - roof.slab;
  wallsOf(m, splitAt(ccw(ring), roof.side), () => 0, roof.wallTop, walls);
  for (const face of roof.faces) {
    m.cap(face, roof.top, tiles);
    m.cap(face, under, COLORS.timber);
  }
  wallsOf(m, splitAt(roof.outline, roof.side), under, roof.top, roof.style === 'flat' ? COLORS.stone : COLORS.timber);
}

const PANE = 60; // cm between two bars, as on the desktop
const BAR = 2.4; // cm, half its thickness

/** Glass on a low kerb between thin bars: what grows inside is what one wants to see. */
function glasshouse(frame: Mesh, glass: Mesh, outline: Point[], top: number, drawn: Point[] | null, tint: Color): void {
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

  const bar = (a: Point, za: number, b: Point, zb: number) => frame.limb([a.x, a.y, za], [b.x, b.y, zb], BAR, BAR, COLORS.metal, 4);
  frame.band(closed(ring), 8, 0, kerb, COLORS.stone);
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
function coldFrame(frame: Mesh, glass: Mesh, ring: Point[], top: number, tint: Color): void {
  frame.band(closed(ring), 4, 0, top, COLORS.wood);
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

function fence(m: Mesh, points: Point[], top: number, style: string, given: Paint | null): void {
  if (style === 'STONE_WALL') return m.band(points, 18, 0, top, own(given, COLORS.stone));
  if (style === 'BOARD_FENCE') return m.band(points, 5, 4, top, own(given, COLORS.wood));
  const isWood = style === 'WOODEN_FENCE' || style === '';
  const color = own(given, isWood ? COLORS.wood : COLORS.metal);
  for (const p of along(points, 150)) post(m, p, isWood ? 4 : 2.5, top, color);
  for (const z of [0.28, 0.82]) m.band(points, 3, top * z - 3, top * z + 3, color);
  for (const p of along(points, isWood ? 16 : 24)) post(m, p, isWood ? 2.6 : 0.8, top * 0.95, color);
}

function hedge(m: Mesh, points: Point[], width: number, top: number, green: Color): void {
  const step = Math.max(width * 0.7, 35);
  along(points, step).forEach((p, i) => {
    const color = mix(green, COLORS.lawn, (i % 3) * 0.14);
    m.ball([p.x, p.y, top * 0.48], Math.max(width / 2, step * 0.72), top * 0.52, color, { fine: true, lumps: 0.05, seed: i });
  });
}

const FRAMES = new Set(['PERGOLA', 'SWING', 'TRELLIS']);
const TABLES = new Set(['TABLE_RECTANGULAR', 'TABLE_ROUND', 'PICNIC_TABLE', 'TRAMPOLINE', 'BENCH', 'CHAIR']);

function furniture(m: Mesh, d: Drawable, ring: Point[], top: number, color: Color): void {
  const middle = middleOf(ring);
  const inner = towards(ring, 0.12);
  const corners = ring.length > 8 ? inner.filter((_, i) => i % 7 === 0) : inner;
  if (FRAMES.has(d.objectType)) {
    const wood = own(d.fill, COLORS.wood);
    for (const p of corners) post(m, p, 5, top, wood);
    m.band(closed(inner), 8, top - 10, top, wood);
    const [a, b, c, e] = inner;
    if (d.objectType === 'PERGOLA' && a && b && c && e && inner.length === 4) {
      for (let i = 1; i < 7; i += 1) {
        const t = i / 7;
        const at = (p: Point, q: Point) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        m.band([at(a, b), at(e, c)], 6, top, top + 6, wood);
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
    post(m, middle, 3, top, COLORS.wood);
    m.skirt([middle.x, middle.y, top], r, top * 0.16, own(d.fill, paint('#ecd9b4')), 10);
    return;
  }
  if (d.objectType === 'GARDEN_LIGHT') {
    post(m, middle, 3, top * 0.85, COLORS.metal);
    m.bead([middle.x, middle.y, top * 0.9], 9, paint('#f7e7b0'));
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
export function buildGround(plan: PlanModel, shapes: Drawable[], day: IsoDate): Layer {
  const out = layer();
  const raws = rawsOf(plan);
  const m = new Mesh();
  const [glass, frame] = [new Mesh(), new Mesh()];
  const ridgeOf = (raw: RawObject): Point[] | null => {
    const ridge = shapes.find((s) => s.id === raw.metadata?.ridge_item_id);
    return ridge?.kind === 'polyline' && ridge.objectType === 'ROOF_RIDGE' ? ridge.points : null;
  };
  const { width, height } = plan.canvas;
  m.prism([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }], -14, 0, shade(COLORS.ground, 0.92), COLORS.ground);
  const levels = levelsOf(shapes.filter((d) => d.kind !== 'text' && d.role !== 'plant' && !heightOf(raws.get(d.id) ?? {}, day)));
  const step = Math.min(0.6, FLOOR / Math.max(1, ...levels.values()));
  for (const d of shapes) {
    if (d.kind === 'text' || d.role === 'plant') continue;
    const raw = raws.get(d.id) ?? {};
    const top = heightOf(raw, day) ?? 0;
    const style = typeof raw.path_fence_style === 'string' ? raw.path_fence_style : '';
    const floor = (levels.get(d.id) ?? 1) * step;
    if (d.kind === 'polyline') {
      if (d.objectType === 'ROOF_RIDGE' || d.objectType === 'STRING_LIGHTS') continue;
      if (d.category === 'hedge') hedge(m, d.points, Math.max(d.strokeWidth, 50), top || 150, own(d.line, COLORS.hedge));
      else if (d.objectType === 'FENCE' || d.objectType === 'WALL') {
        fence(m, d.points, top, d.objectType === 'WALL' ? 'STONE_WALL' : style, d.line);
      } else if (style === 'STEPPING_STONES') {
        for (const p of along(d.points, d.strokeWidth * 1.35)) {
          m.prism(ringOf({ ...d, kind: 'circle', center: p, radius: d.strokeWidth / 2 }, 7), 0, floor + 0.5, own(d.line, COLORS.stone));
        }
      } else m.band(d.points, Math.max(d.strokeWidth, 3), 0, floor, own(d.line, style === 'WOODEN_BOARDWALK' ? COLORS.wood : COLORS.paved));
      continue;
    }
    const ring = ringOf(d);
    if (ring.length < 3) continue;
    if (d.role === 'bed') {
      const bed = new Mesh();
      const soil = surfaceOf(raw, day);
      if (d.objectType === 'TRELLIS') furniture(bed, d, ring, top, COLORS.wood);
      else if (d.objectType === 'POND_POOL') {
        bed.prism(ring, 0, soil + floor, COLORS.stone, own(d.fill, COLORS.water));
      } else if (top > 0) {
        // The colour is that of the box; earth stays earth.
        const rim = own(d.fill, COLORS.rim);
        bed.prism(ring, 0, soil - (soil === top ? 2 : 0), rim, COLORS.soil);
        bed.band(closed(ring), Math.min(6, top / 4), 0, top, rim);
      } else {
        const earth = own(d.fill, COLORS.bed);
        bed.prism(ring, 0, floor, shade(earth, 0.9), earth);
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
        const tiles = isFlat ? shade(COLORS.stone, 1.04) : isHouse ? COLORS.roof : shade(COLORS.roof, 0.92);
        building(m, ring, top, roof, isHouse ? COLORS.house : own(d.fill, COLORS.wood), isHouse || isFlat ? own(d.fill, tiles) : tiles);
        break;
      }
      case 'glass':
        if (d.objectType === 'GREENHOUSE') glasshouse(frame, glass, ring, top, ridgeOf(raw), own(d.fill, COLORS.glass));
        else coldFrame(frame, glass, ring, top, own(d.fill, COLORS.glass));
        break;
      case 'hedge': {
        const green = own(d.fill, COLORS.hedge);
        m.prism(towards(ring, 0.02), 0, top * 0.94, green, shade(green, 1.05));
        hedge(m, closed(towards(ring, 0.12)), 60, top, green);
        break;
      }
      default: {
        const isWater = d.category === 'water';
        const color = own(d.fill, COLORS[d.category as keyof typeof COLORS] ?? COLORS.furniture);
        if (top) furniture(m, d, ring, top, isWater ? own(d.fill, COLORS.stone) : color);
        else m.prism(ring, 0, floor, color);
        if (top && isWater) m.prism(towards(ring, 0.12), top, top + 0.6, COLORS.water);
      }
    }
  }
  out.put(m.geometry(), []);
  if (frame.triangles) out.putThrough(frame.geometry(), 'frame');
  if (glass.triangles) out.putThrough(glass.geometry(), 'glass');
  return out;
}

// --- the plants ----------------------------------------------------------------------------

export interface PlantOptions {
  day: IsoDate;
  highlights: Map<string, ActivityKind[]>;
  absent: ReadonlySet<string>;
  /** Only the plants of this bed: a tree in front of it would be in the way. */
  focusBedId: string | null;
  colorOf(kind: ActivityKind): Color;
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

export function buildPlants(plan: PlanModel, spots: Map<string, Spot>, options: PlantOptions): PlantLayer {
  const { day, highlights, absent, focusBedId, colorOf } = options;
  const out = layer();
  const raws = rawsOf(plan);
  const shown = new Set<string>();
  const kinds = new Map<string, { build: () => Mesh; isPale: boolean; ids: string[]; places: Matrix4[] }>();
  const marks = new Map<ActivityKind, Matrix4[]>();
  const up = new Vector3(0, 0, 1);
  [...spots].forEach(([id, spot], index) => {
    const plant = plan.plantById.get(id);
    const raw = raws.get(id);
    if (!plant || !raw || (focusBedId && plant.bedId !== focusBedId)) return;
    const [work] = highlights.get(id) ?? [];
    if (work) {
      // A coloured plate under the plant, seen from every side.
      const r = Math.max(spot.radius * 1.3, 7);
      const flat = new Matrix4().compose(new Vector3(spot.x, spot.y, spot.z + FLOOR + 0.4 + (index % 9) * 0.06), new Quaternion(), new Vector3(r, r, 1));
      marks.set(work, [...(marks.get(work) ?? []), flat]);
    }
    if (work || !absent.has(id)) shown.add(id);
    if (absent.has(id)) return;
    const tint = ownFill(raw)?.color;
    const look = { ...lookOf(raw, plant), ...(tint && { tint }) };
    const season = seasonOf(look, plant, plan, day);
    const { radius } = spot;
    const h = stepped(spot.height / radius, 1.2);
    const rough = {
      leaves: Math.round(season.leaves * 4) / 4,
      autumn: Math.round(season.autumn * 2) / 2,
      bloom: season.bloom > 0.35 ? 1 : 0,
      ripe: season.ripe > 0.35 ? 1 : 0,
    };
    const isPale = highlights.size > 0 && !work;
    const rand = random(index * 31 + Math.round(spot.x) * 7 + Math.round(spot.y));
    const variant = look.form === 'canopy' ? index % 2 : 0;
    const key = [raw.plant_species, raw.plant_category, plant.objectType, h, Object.values(rough), isPale, variant, tint].join('|');
    const kind = kinds.get(key) ?? { build: () => buildPlant(look, rough, h, variant), isPale, ids: [], places: [] };
    kinds.set(key, kind);
    kind.ids.push(id);
    // A fan of leek or a sunflower's face keeps its side; the rest is turned at random.
    const turn = look.form === 'flower' ? (rand() - 0.5) * 0.7 : rand() * 2 * Math.PI;
    const size = new Vector3(radius, radius, spot.height / h);
    kind.places.push(new Matrix4().compose(new Vector3(spot.x, spot.y, spot.z), new Quaternion().setFromAxisAngle(up, turn), size));
  });
  for (const { build, isPale, ids, places } of kinds.values()) out.put(build().geometry(), ids, places, isPale);
  for (const [kind, places] of marks) {
    const plate = new Mesh();
    plate.plate([0, 0, 0], 1, colorOf(kind), { sides: 20 });
    out.put(plate.geometry(), [], places);
  }
  return { ...out, shown };
}
