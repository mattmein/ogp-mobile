/**
 * The roof of a building by the desktop's rules (`core/roof_style.py`,
 * `scene3d/builders/roofs.py`): in every style its top is the building's height, and the pitch
 * decides how far the eaves lie below. The tests compare with what the desktop builds.
 */
import type { Point } from '../core/geometry';
import type { RawObject } from '../core/types';
import { clip } from './mesh';

export type RoofStyle = 'gable' | 'hip' | 'shed' | 'flat';
type Height = (p: Point) => number;

export interface Roof {
  style: RoofStyle;
  /** The planes it is made of: their outlines on the plan. */
  faces: Point[][];
  /** Its edge, past the walls by the overhang. */
  outline: Point[];
  /** Its upper side, and how high the walls reach under it. */
  top: Height;
  wallTop: Height;
  /** How thick it is. */
  slab: number;
  /** Which side of a gable's ridge a point is on (0 on it), for splitting the walls there. */
  side: Height | null;
}

export interface Building {
  kind: string;
  raw: RawObject;
  /** Its walls on the plan. */
  ring: Point[];
  /** How far it is turned, in degrees: a shed roof rises towards its own north. */
  turn: number;
  /** The ends of the ridge drawn in the plan. */
  ridge: Point[] | null;
  height: number;
}

const HOUSE = { pitch: 38, overhang: 30, slab: 12 };
const SHED = { pitch: 25, overhang: 20, slab: 12 };
const FLAT = { pitch: 0, overhang: 15, slab: 20 };
const RIDGE_TILE = 5; // cm above the two planes
const EAVE_FLOOR = 220; // cm: a door fits
const EAVE_SHARE = 0.75;

const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const lengthOf = (a: Point) => Math.hypot(a.x, a.y);
const unit = (a: Point): Point => ({ x: a.x / (lengthOf(a) || 1), y: a.y / (lengthOf(a) || 1) });
const left = (a: Point): Point => ({ x: -a.y, y: a.x });
const next = <T>(list: T[], i: number): T => list[(i + 1) % list.length] as T;

/** Counter-clockwise and without repeated points. */
export function ccw(ring: Point[]): Point[] {
  const points = ring.filter((p, i) => lengthOf(minus(p, next(ring, i))) > 1e-6);
  const area = points.reduce((sum, a, i) => sum + a.x * next(points, i).y - next(points, i).x * a.y, 0);
  return area < 0 ? points.reverse() : points;
}

export const isConvex = (ring: Point[]) =>
  ring.every((a, i) => {
    const [b, c] = [next(ring, i), next(ring, i + 1)];
    const [u, v] = [minus(b, a), minus(c, b)];
    return u.x * v.y - u.y * v.x >= -1e-6 * lengthOf(u) * lengthOf(v);
  });

/** The ring with every edge moved outwards; very sharp corners are cut off. */
export function widened(ring: Point[], distance: number): Point[] {
  if (!distance) return ring;
  return ring.flatMap((p, i) => {
    const before = unit(minus(p, ring.at(i - 1) as Point));
    const after = unit(minus(next(ring, i), p));
    const [a, b] = [left(before), left(after)].map((n) => ({ x: -n.x, y: -n.y })) as [Point, Point];
    const scale = 1 + dot(a, b);
    const move = (n: Point, by = distance): Point => ({ x: p.x + n.x * by, y: p.y + n.y * by });
    if (scale < 0.4999 && before.x * after.y - before.y * after.x > 0) return [move(a), move(b)];
    return [move({ x: a.x + b.x, y: a.y + b.y }, distance / Math.max(scale, 0.125))];
  });
}

/** For a building without a drawn ridge: the long axis of its box, along its longest wall. */
function longAxis(ring: Point[]): [Point, Point] {
  const edges = ring.map((a, i) => minus(next(ring, i), a));
  const along = unit(edges.reduce((a, b) => (lengthOf(b) > lengthOf(a) + 1e-9 ? b : a)));
  const across = left(along);
  const span = (axis: Point) => {
    const at = ring.map((p) => dot(p, axis));
    return [Math.min(...at), Math.max(...at)] as const;
  };
  const [[u0, u1], [v0, v1]] = [span(along), span(across)];
  const at = (u: number, v: number): Point => ({ x: along.x * u + across.x * v, y: along.y * u + across.y * v });
  const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
  return u1 - u0 >= v1 - v0 ? [at(u0, v), at(u1, v)] : [at(u, v0), at(u, v1)];
}

const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const tan = (degrees: number) => Math.tan((degrees * Math.PI) / 180);

function styleOf(raw: RawObject): { style: RoofStyle | null; pitch: number | null; overhang: number | null } {
  const { roof_style: style, roof_pitch_deg, roof_overhang_cm } = raw.metadata ?? {};
  const [pitch, overhang] = [number(roof_pitch_deg), number(roof_overhang_cm)];
  return {
    style: style === 'gable' || style === 'hip' || style === 'shed' || style === 'flat' ? style : null,
    pitch: pitch !== null && pitch > 0 ? Math.min(60, Math.max(5, pitch)) : null,
    overhang: overhang !== null ? Math.min(150, Math.max(0, overhang)) : null,
  };
}

/** Null where no roof can be built: the building is a plain block then. */
export function roofOf(building: Building): Roof | null {
  const { kind, raw, height, turn } = building;
  const ring = ccw(building.ring);
  if (ring.length < 3) return null;
  const chosen = styleOf(raw);
  const isHouse = kind === 'HOUSE';
  const north: Point = { x: -Math.sin((turn * Math.PI) / 180), y: Math.cos((turn * Math.PI) / 180) };
  const drawn = isHouse && building.ridge?.length ? building.ridge : null;

  if (chosen.style === 'flat' || (!chosen.style && isHouse && !drawn)) {
    const slab = Math.min(FLAT.slab, 0.3 * height);
    const outline = widened(ring, chosen.overhang ?? FLAT.overhang);
    return { style: 'flat', faces: [outline], outline, top: () => height, wallTop: () => height - slab, slab, side: null };
  }

  const base = isHouse ? HOUSE : SHED;
  const { slab } = base;
  const steepest = tan(chosen.pitch ?? base.pitch);
  const floor = Math.min(EAVE_FLOOR, EAVE_SHARE * (height - slab));
  /** As steep as asked for, unless the walls would end below a door. */
  const slopeFor = (reach: number, room: number) => (steepest * reach > room ? Math.max(0, room / Math.max(reach, 1e-6)) : steepest);

  const shed = (overhang: number): Roof => {
    const outline = widened(ring, overhang);
    const peak = Math.max(...outline.map((p) => dot(p, north)));
    const slope = slopeFor(peak - Math.min(...ring.map((p) => dot(p, north))), height - slab - floor);
    const top: Height = (p) => height - slope * (peak - dot(p, north));
    return { style: 'shed', faces: [outline], outline, top, wallTop: (p) => top(p) - slab, slab, side: null };
  };

  const hip = (overhang: number): Roof | null => {
    if (ring.length > 64 || !isConvex(ring)) return null;
    const outline = widened(ring, overhang);
    const inside = outline.map((a, i): Height => {
      const inward = left(unit(minus(next(outline, i), a)));
      return (p) => dot(minus(p, a), inward);
    });
    // Every edge carries the part of the roof that is nearest to it.
    const faces = inside.map((own) =>
      inside.reduce((face, other) => (other === own ? face : clip(face, (p) => other(p) - own(p))), outline),
    );
    const nearest: Height = (p) => Math.max(0, Math.min(...inside.map((of) => of(p))));
    const reach = Math.max(...faces.flat().map(nearest));
    const slope = slopeFor(reach - overhang, height - slab - floor);
    const eave = height - slope * reach;
    if (eave - slab <= 1) return null;
    return {
      style: 'hip', faces, outline, top: (p) => eave + slope * nearest(p),
      wallTop: () => eave + slope * overhang - slab, slab, side: null,
    };
  };

  const gable = (overhang: number): Roof | null => {
    const middle = { x: (Math.min(...ring.map((p) => p.x)) + Math.max(...ring.map((p) => p.x))) / 2, y: (Math.min(...ring.map((p) => p.y)) + Math.max(...ring.map((p) => p.y))) / 2 };
    // The desktop's picture of a tool shed has its ridge along the height, whatever its shape.
    const isSprite = kind === 'TOOL_SHED' && raw.type === 'rectangle';
    const [from, to] = drawn ?? (isSprite ? [middle, { x: middle.x + north.x, y: middle.y + north.y }] : longAxis(ring));
    if (!from || !to || lengthOf(minus(to, from)) < (isSprite ? 0 : 1)) return null;
    const across = left(unit(minus(to, from)));
    const side: Height = (p) => dot(minus(p, from), across);
    const crease = height - RIDGE_TILE;
    const apex = crease - slab;
    const reach = Math.max(...ring.map((p) => Math.abs(side(p))));
    if (apex <= 1 || reach <= 1e-6) return null;
    const slope = slopeFor(reach, apex - Math.min(EAVE_FLOOR, EAVE_SHARE * apex));
    const outline = widened(ring, overhang);
    const faces = [clip(outline, side), clip(outline, (p) => -side(p))];
    if (faces.some((face) => face.length < 3)) return null; // the ridge misses the building
    const top: Height = (p) => crease - slope * Math.abs(side(p));
    return { style: 'gable', faces, outline, top, wallTop: (p) => top(p) - slab, slab, side };
  };

  /** With the longest overhang, up to the one asked for, that keeps the eaves off the ground. */
  const keptUp = (build: (overhang: number) => Roof | null): Roof | null => {
    const isUp = (roof: Roof | null) =>
      roof !== null && Math.min(...roof.outline.map(roof.top)) - slab >= floor / 2 - 1e-6;
    const whole = build(chosen.overhang ?? base.overhang);
    if (isUp(whole)) return whole;
    let [low, high, best] = [0, chosen.overhang ?? base.overhang, build(0)];
    for (let i = 0; i < 12 && isUp(best); i += 1) {
      const middle = (low + high) / 2;
      const trial = build(middle);
      if (isUp(trial)) [low, best] = [middle, trial];
      else high = middle;
    }
    return best;
  };

  if (height - slab <= 1) return null;
  if (chosen.style === 'shed') return keptUp(shed);
  return (chosen.style === 'hip' && keptUp(hip)) || keptUp(gable);
}

/** The ridge of a glasshouse: the drawn one, else its long axis. */
export const ridgeOfGlass = (ring: Point[], drawn: Point[] | null): Point[] => drawn ?? longAxis(ccw(ring));
