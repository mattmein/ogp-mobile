/**
 * What casts a shadow in the sun map, by the desktop's rules (ui/canvas/sun_shadow_controller.py):
 * only things whose height the plan knows, as upright blocks on their outline; pitched roofs, crowns,
 * fences, frames and parasols by their form. One rule is the app's own: bare branches let light through.
 */
import { type Drawable, type Point, ringOf } from '../core/geometry';
import { plantPresent, rawsOf } from '../core/plan';
import type { IsoDate, PlanModel, RawObject } from '../core/types';
import { canopyOf, heightOf, surfaceOf } from '../view3d/heights';
import { lookOf, seasonOf } from '../view3d/looks';
import { ccw, roofOf } from '../view3d/roofs';
import type { Body, Caster, Crown } from './hours';
import type { Sun } from './position';

const BUILDINGS = new Set(['HOUSE', 'GARAGE_SHED', 'TOOL_SHED']);
/** Filled with soil: what grows in them gets the sun on their top. */
const HOLDERS = new Set(['GARDEN_BED', 'RAISED_BED', 'CONTAINER', 'CONTAINER_ROUND', 'WALL_PLANTER', 'PLANTER_POT', 'COLD_FRAME']);

/**
 * The share of the sun that gets through things made of posts and slats, and of a glasshouse,
 * whose panes count as open. The desktop measures it for every sun; it stays within a tenth of these.
 */
const FRAMES: Record<string, number> = {
  GREENHOUSE: 0.65, PERGOLA: 0.64, TRELLIS: 0.69, HAMMOCK: 0.69, GARDEN_LIGHT: 0.69, SWING: 0.79,
};

/**
 * What a crown without a single leaf lets through. Measured values reach from 0.47 (horse chestnut) to
 * 0.6 (sugar maple). The desktop's crowns are as dense in winter as in summer.
 */
const BARE = 0.5;

/** The part of a tree's height its crown takes up. */
const CROWNS: Record<string, [from: number, to: number]> = { canopy: [0.27, 1], palm: [0.58, 1] };
const CONE_FROM = 0.1;

const at = (z: number) => (p: Point) => ({ x: p.x, y: p.y, z });
const block = (ring: Point[], from: number, to: number): Body => ({ foot: ring.map(at(from)), head: ring.map(at(to)) });

function building(d: Drawable, raw: RawObject, height: number, ridge: Point[] | null): Body[] {
  const ring = ccw(ringOf(d));
  const roof = BUILDINGS.has(d.objectType) && d.kind === 'polygon'
    ? roofOf({ kind: d.objectType, raw, ring, turn: d.turn, ridge, height })
    : null;
  // The desktop takes a flat roof as a plain block, without its overhang.
  if (!roof || roof.style === 'flat') return [block(ring, 0, height)];
  const { side, wallTop, top, slab } = roof;
  const corners = ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const [da, db] = side ? [side(a), side(b)] : [0, 0];
    const t = da / (da - db);
    return da * db < 0 ? [a, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }] : [a];
  });
  const walls = corners.map((a, i): Body => {
    const wall = [a, corners[(i + 1) % corners.length] ?? a];
    return { foot: wall.map(at(0)), head: wall.map((p) => at(wallTop(p))(p)) };
  });
  const planes = roof.faces.map((face): Body => ({
    foot: ccw(face).map((p) => at(top(p) - slab)(p)),
    head: ccw(face).map((p) => at(top(p))(p)),
  }));
  return [...walls, ...planes];
}

function crown(form: string, center: Point, radius: number, height: number, base: number): Body | Crown | null {
  const span = CROWNS[form];
  if (span) return { center, radius, from: base + span[0] * height, to: base + span[1] * height };
  if (form !== 'conifer') return null;
  const ring = ringOf({ kind: 'circle', center, radius } as Drawable, 24);
  const tip = at(base + height)(center);
  return { foot: ring.map(at(base + CONE_FROM * height)), head: ring.map(() => tip) };
}

/** Rails, posts and pickets or bars, in centimetres. Desktop: core/scene3d/builders/fences.py. */
const FENCES: Record<string, { post: number; every: number; rail: number; filling: (across: number, along: number) => number; open: number }> = {
  WOODEN_FENCE: { post: 9, every: 200, rail: 12, open: 4, filling: (across, along) => (7.44 * across + 2.2 * along) / 12 },
  METAL_FENCE: { post: 4, every: 200, rail: 5, open: 12, filling: (across, along) => (1.6 * across + 1.6 * along) / 11 },
  CHAIN_LINK: { post: 5, every: 250, rail: 3, open: 8, filling: (across) => 0.066 * across },
};

const styleOf = (raw: RawObject, type: string): string => {
  const style = raw.path_fence_style;
  if (typeof style === 'string' && style && style !== 'NONE') return style;
  return type === 'FENCE' && raw.metadata?.fence_panel_style !== 'PLAIN' ? 'WOODEN_FENCE' : '';
};

/** How much sun one stretch of a fence lets through; seen at a slant its gaps close. */
function fenceThrough(style: string, a: Point, b: Point, width: number, height: number): Caster['through'] {
  const fence = FENCES[style];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!fence || !length) return 0;
  const angle = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI;
  const share = (n: number) => Math.min(1, Math.max(0, n));
  const posts = (Math.ceil(length / fence.every) + 1) * Math.max(fence.post, width);
  return ({ azimuth }: Sun) => {
    const turn = ((azimuth - angle) * Math.PI) / 180;
    const [across, along] = [Math.max(Math.abs(Math.sin(turn)), 1e-6), Math.abs(Math.cos(turn))];
    const filled = (share(fence.filling(across, along) / across) * Math.max(0, height - fence.open)) / height;
    return share(1 - (posts * (across + along)) / (length * across)) * share(1 - fence.rail / height) * (1 - filled);
  };
}

/** A parasol is a disc on a pole nobody sees. */
function parasol(d: Drawable, height: number): [from: number, to: number] {
  if (d.kind !== 'circle') return [0, height];
  const tip = height - Math.min(7, 0.05 * height) - 2;
  const drop = Math.min(0.32 * (d.radius - 2), 0.35 * tip);
  const rim = tip - drop;
  return [rim - Math.min(8, 0.25 * drop + 2, 0.5 * rim), rim];
}

/** A place whose sun is asked for on its top, and not on the ground under it. */
export interface Bed {
  id: string;
  ring: Point[];
  floor: number;
}

export interface Scene {
  casters: Caster[];
  /** Raised beds and pots. */
  beds: Bed[];
  /** What stands there and is solid: nobody asks for the sun under a house. */
  solids: Point[][];
}

export function sceneOf(plan: PlanModel, shapes: readonly Drawable[], day: IsoDate): Scene {
  const raws = rawsOf(plan);
  const scene: Scene = { casters: [], beds: [], solids: [] };
  const ridgeOf = (raw: RawObject): Point[] | null => {
    const ridge = shapes.find((s) => s.id === raw.metadata?.ridge_item_id);
    return ridge?.kind === 'polyline' && ridge.objectType === 'ROOF_RIDGE' ? ridge.points : null;
  };

  for (const d of shapes) {
    const raw = raws.get(d.id);
    const type = d.objectType;
    if (!raw || d.kind === 'text' || raw.type === 'arc' || raw.type === 'bezier') continue;
    if (type === 'STRING_LIGHTS' || type === 'ROOF_RIDGE' || raw.metadata?.layout_guide) continue;
    const height = heightOf(raw, day);
    if (!height) continue;
    const cast = (parts: Caster['parts'], through: Caster['through'] = 0, own: Point[] | null = null) =>
      scene.casters.push({ id: d.id, parts, through, own });

    if (d.kind === 'polyline') {
      const style = styleOf(raw, type);
      const half = Math.max(d.strokeWidth, 1) / 2;
      d.points.slice(1).forEach((b, i) => {
        const a = d.points[i] ?? b;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (!length) return;
        const [u, v] = [((b.x - a.x) / length) * half, ((b.y - a.y) / length) * half];
        const ring = ccw([{ x: a.x - v, y: a.y + u }, { x: a.x + v, y: a.y - u }, { x: b.x + v, y: b.y - u }, { x: b.x - v, y: b.y + u }]);
        const isOpen = style in FENCES;
        cast([block(ring, 0, height)], isOpen ? fenceThrough(style, a, b, d.strokeWidth, height) : 0);
        if (!isOpen) scene.solids.push(ring);
      });
      continue;
    }

    const plant = plan.plantById.get(d.id);
    if (plant) {
      if (!plantPresent(plant, day)) continue;
      const look = lookOf(raw, plant);
      const base = surfaceOf(raws.get(plant.bedId ?? ''), day);
      const radius = (d.kind === 'circle' && canopyOf(raw, day)) || (d.kind === 'circle' ? d.radius : 0);
      const through = look.autumn ? BARE * (1 - seasonOf(look, plant, plan, day).leaves) : 0;
      const top = type === 'TREE' && d.kind === 'circle' ? crown(look.form, d.center, radius, height, base) : null;
      const ring = ccw(ringOf(d.kind === 'circle' ? { ...d, radius } : d, 24));
      // Under a tree is the ground in its shade; anything lower is itself what stands in the sun.
      cast([top ?? block(ring, base, base + height)], through, top ? null : ring);
      // What hangs over the edge of its raised bed gets the sun of the bed.
      if (base && !top) scene.beds.push({ id: plant.bedId ?? '', ring, floor: base });
      continue;
    }

    const ring = ccw(ringOf(d));
    if (type in FRAMES) cast([block(ring, 0, height)], FRAMES[type]);
    else if (type === 'PARASOL') cast([block(ring, ...parasol(d, height))]);
    else {
      cast(building(d, raw, height, ridgeOf(raw)));
      if (HOLDERS.has(type)) scene.beds.push({ id: d.id, ring, floor: surfaceOf(raw, day) });
      else scene.solids.push(ring);
    }
  }
  return scene;
}
