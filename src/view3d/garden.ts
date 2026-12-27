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
import type { ActivityKind, IsoDate, PlanModel, RawObject } from '../core/types';
import { heightOf, plantHeight, surfaceOf } from './heights';
import { lookOf, seasonOf } from './looks';
import { clip, Mesh, mix, shade } from './mesh';
import { buildPlant, random, slimmest } from './plants';

const paint = (hex: string) => new Color(hex);
const COLORS = {
  ground: paint('#dfe8cd'), lawn: paint('#cbdcae'), bed: paint('#a98a6c'), soil: paint('#97795d'), rim: paint('#cdb08a'),
  paved: paint('#ddd6c8'), water: paint('#a6cedb'), house: paint('#efe3d0'), roof: paint('#cb9179'), glass: paint('#d3e8ea'),
  wood: paint('#cdb08a'), hedge: paint('#94b684'), furniture: paint('#d8ccb8'), line: paint('#c9b69a'), stone: paint('#cfc8ba'),
  metal: paint('#a9b0ac'),
};

/** One light and flat material for everything; the colours are in the corners. */
const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide });
/** The same, washed out: plants with nothing to do while others have. */
const pale = new MeshLambertMaterial({
  vertexColors: true, flatShading: true, side: DoubleSide, color: 0xdadada, emissive: 0xdfe8cd, emissiveIntensity: 0.2,
});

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

function layer(): Layer & { put(geometry: BufferGeometry, ids: string[], places?: Matrix4[], isPale?: boolean): void } {
  const group = new Group();
  const ids = new Map<Object3D, string[]>();
  return {
    group,
    put(geometry, own, places, isPale = false) {
      const look = isPale ? pale : material;
      const mesh = places ? new InstancedMesh(geometry, look, places.length) : new SceneMesh(geometry, look);
      if (places && mesh instanceof InstancedMesh) places.forEach((place, i) => mesh.setMatrixAt(i, place));
      mesh.castShadow = true;
      mesh.customDepthMaterial = shadow;
      mesh.receiveShadow = true;
      ids.set(mesh, own);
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

/** Walls up to a roof: a gable along its ridge line, a hip, or flat. */
function building(m: Mesh, ring: Point[], top: number, style: string, ridge: Point[] | null, walls: Color, roof: Color): void {
  if (style === 'flat' || ring.length < 4) {
    m.prism(ring, 0, top, walls, shade(COLORS.stone, 1.04));
    return;
  }
  const eave = top * 0.6;
  const middle = middleOf(ring);
  let slopes: { face: Point[]; height: (p: Point) => number }[] = [];
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const inside = (p: Point) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
    const sign = inside(middle) < 0 ? -1 : 1;
    return { a, b, length, inside: (p: Point) => sign * inside(p) };
  });
  if (style === 'hip') {
    // Every wall carries the part of the roof that is nearest to it.
    const faces = edges.map((edge) =>
      edges.reduce((face, other) => (other === edge ? face : clip(face, (p) => other.inside(p) - edge.inside(p) + 1e-6)), ring),
    );
    const deepest = Math.max(1, ...edges.flatMap((edge, i) => (faces[i] ?? []).map(edge.inside)));
    slopes = edges.map((edge, i) => ({
      face: faces[i] ?? [],
      height: (p) => eave + (top - eave) * Math.min(1, Math.max(0, edge.inside(p) / deepest)),
    }));
  } else {
    const long = edges.reduce((a, b) => (b.length > a.length ? b : a));
    const [from, to] = ridge ?? [middle, { x: middle.x + long.b.x - long.a.x, y: middle.y + long.b.y - long.a.y }];
    if (!from || !to) return;
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const off = (p: Point) => ((to.x - from.x) * (p.y - from.y) - (to.y - from.y) * (p.x - from.x)) / length;
    const widest = Math.max(1, ...ring.map((p) => Math.abs(off(p))));
    const height = (p: Point) => top - ((top - eave) * Math.abs(off(p))) / widest;
    slopes = [{ face: clip(ring, off), height }, { face: clip(ring, (p) => -off(p)), height }];
  }
  for (const { face, height } of slopes) {
    m.cap(face, height, roof);
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length] ?? a;
      const middlePoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // An edge inside the house is where two slopes meet: no wall there.
      if (!edges.some((edge) => Math.abs(edge.inside(middlePoint)) < 0.5)) return;
      m.quad([a.x, a.y, 0], [b.x, b.y, 0], [b.x, b.y, height(b)], [a.x, a.y, height(a)], walls);
    });
  }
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

function fence(m: Mesh, points: Point[], top: number, style: string): void {
  if (style === 'STONE_WALL') return m.band(points, 18, 0, top, COLORS.stone);
  if (style === 'BOARD_FENCE') return m.band(points, 5, 4, top, COLORS.wood);
  const isWood = style === 'WOODEN_FENCE' || style === '';
  const color = isWood ? COLORS.wood : COLORS.metal;
  for (const p of along(points, 150)) post(m, p, isWood ? 4 : 2.5, top, color);
  for (const z of [0.28, 0.82]) m.band(points, 3, top * z - 3, top * z + 3, color);
  for (const p of along(points, isWood ? 16 : 24)) post(m, p, isWood ? 2.6 : 0.8, top * 0.95, color);
}

function hedge(m: Mesh, points: Point[], width: number, top: number): void {
  const step = Math.max(width * 0.7, 35);
  along(points, step).forEach((p, i) => {
    const color = mix(COLORS.hedge, COLORS.lawn, (i % 3) * 0.14);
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
    for (const p of corners) post(m, p, 5, top, COLORS.wood);
    m.band(closed(inner), 8, top - 10, top, COLORS.wood);
    const [a, b, c, e] = inner;
    if (d.objectType === 'PERGOLA' && a && b && c && e && inner.length === 4) {
      for (let i = 1; i < 7; i += 1) {
        const t = i / 7;
        const at = (p: Point, q: Point) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        m.band([at(a, b), at(e, c)], 6, top, top + 6, COLORS.wood);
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
    m.skirt([middle.x, middle.y, top], r, top * 0.16, paint('#ecd9b4'), 10);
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
  const { width, height } = plan.canvas;
  m.prism([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }], -14, 0, shade(COLORS.ground, 0.92), COLORS.ground);
  const levels = levelsOf(shapes.filter((d) => d.kind !== 'text' && d.role !== 'plant' && !heightOf(raws.get(d.id) ?? {}, day)));
  const step = Math.min(0.6, FLOOR / Math.max(1, ...levels.values()));
  for (const d of shapes) {
    if (d.kind === 'text' || d.role === 'plant') continue;
    const raw = raws.get(d.id) ?? {};
    const top = heightOf(raw, day) ?? 0;
    const style = typeof raw.path_fence_style === 'string' ? raw.path_fence_style : '';
    const metadata = raw.metadata ?? {};
    const floor = (levels.get(d.id) ?? 1) * step;
    if (d.kind === 'polyline') {
      if (d.objectType === 'ROOF_RIDGE' || d.objectType === 'STRING_LIGHTS') continue;
      if (d.category === 'hedge') hedge(m, d.points, Math.max(d.strokeWidth, 50), top || 150);
      else if (d.objectType === 'FENCE' || d.objectType === 'WALL') {
        fence(m, d.points, top, d.objectType === 'WALL' ? 'STONE_WALL' : style);
      } else if (style === 'STEPPING_STONES') {
        for (const p of along(d.points, d.strokeWidth * 1.35)) {
          m.prism(ringOf({ ...d, kind: 'circle', center: p, radius: d.strokeWidth / 2 }, 7), 0, floor + 0.5, COLORS.stone);
        }
      } else m.band(d.points, Math.max(d.strokeWidth, 3), 0, floor, style === 'WOODEN_BOARDWALK' ? COLORS.wood : COLORS.paved);
      continue;
    }
    const ring = ringOf(d);
    if (ring.length < 3) continue;
    if (d.role === 'bed') {
      const bed = new Mesh();
      const soil = surfaceOf(raw, day);
      if (d.objectType === 'TRELLIS') furniture(bed, d, ring, top, COLORS.wood);
      else if (d.objectType === 'POND_POOL') {
        bed.prism(ring, 0, soil + floor, COLORS.stone, COLORS.water);
      } else if (top > 0) {
        bed.prism(ring, 0, soil - (soil === top ? 2 : 0), COLORS.rim, COLORS.soil);
        bed.band(closed(ring), Math.min(6, top / 4), 0, top, COLORS.rim);
      } else bed.prism(ring, 0, floor, shade(COLORS.bed, 0.9), COLORS.bed);
      out.put(bed.geometry(), [d.id]);
      continue;
    }
    switch (d.category) {
      case 'house': {
        const ridge = shapes.find((s) => s.id === metadata.ridge_item_id && s.kind === 'polyline');
        const isHouse = d.objectType === 'HOUSE';
        building(m, ring, top, String(metadata.roof_style ?? ''), ridge?.kind === 'polyline' ? ridge.points : null, isHouse ? COLORS.house : COLORS.wood, isHouse ? COLORS.roof : shade(COLORS.roof, 0.92));
        break;
      }
      case 'glass':
        building(m, ring, top, d.objectType === 'GREENHOUSE' ? '' : 'flat', null, COLORS.glass, shade(COLORS.glass, 1.04));
        break;
      case 'hedge':
        m.prism(towards(ring, 0.02), 0, top * 0.94, COLORS.hedge, shade(COLORS.hedge, 1.05));
        hedge(m, closed(towards(ring, 0.12)), 60, top);
        break;
      default: {
        const color = COLORS[d.category as keyof typeof COLORS] ?? COLORS.furniture;
        if (top) furniture(m, d, ring, top, d.category === 'water' ? COLORS.stone : color);
        else m.prism(ring, 0, floor, color);
        if (top && d.category === 'water') m.prism(towards(ring, 0.12), top, top + 0.6, COLORS.water);
      }
    }
  }
  out.put(m.geometry(), []);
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
    const look = lookOf(raw, plant);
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
    const key = [raw.plant_species, raw.plant_category, plant.objectType, h, Object.values(rough), isPale, variant].join('|');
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
