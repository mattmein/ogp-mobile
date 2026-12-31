/**
 * What grows on all levels but the lowest: limbs that branch until they fill the crown, and single
 * leaves. As in plants.ts a plant's radius is 1 and its height `h`.
 */
import type { Color } from 'three';
import type { Point } from '../core/geometry';
import { add, type Mesh, mix, shade, unit, type Vec } from './mesh';

export interface Tones {
  dark: Color;
  green: Color;
  light: Color;
  bark: Color;
}
/** A spot on the outside where something may hang, and the way out of the leaves. */
export interface Place {
  at: Vec;
  out: Vec;
}
export interface Growth extends Tones {
  m: Mesh;
  h: number;
  shape: string;
  /** Share of the height below the crown. */
  clear: number;
  /** Radius of the trunk. */
  thick: number;
  /** One trunk, or several stems from the ground. */
  stems: number;
  /** How many leaves there are in summer, and their length. */
  leaves: number;
  leaf: number;
  /** 0 bare, 1 in full leaf. */
  dressed: number;
  rand: () => number;
}
export interface Cloud {
  at: Vec;
  rx: number;
  rz: number;
}

const GOLD = Math.PI * (3 - Math.sqrt(5));
const TURN = 2 * Math.PI;
const off = (rand: () => number, k: number): Vec => [(rand() - 0.5) * k, (rand() - 0.5) * k, (rand() - 0.5) * k];

/** How wide a crown is at a height of 0..1. */
const OUTLINE: Record<string, (t: number) => number> = {
  columnar: (t) => 0.95 * Math.sin(Math.PI * (0.12 + t * 0.84)) ** 0.5,
  pyramidal: (t) => 1.05 * (1 - t) ** 0.75 * Math.min(1, 0.45 + t * 4),
  oval: (t) => Math.sin(Math.PI * (0.08 + 0.88 * t)) ** 0.7,
  spreading: (t) => Math.sin(Math.PI * (0.14 + 0.8 * t ** 0.8)) ** 0.5,
  umbrella: (t) => Math.sin(Math.PI * (0.2 + 0.72 * t)) ** 0.4,
  vase: (t) => 0.35 + 0.65 * Math.sin(Math.PI * 0.62 * t),
  shrub: (t) => Math.sin(Math.PI * (0.3 + 0.64 * t)) ** 0.5,
};
const round = (t: number) => Math.sqrt(Math.max(0, 1 - (1.8 * t - 0.88) ** 2));

const STEP = 0.075; // how far a twig grows at a time

/** The wood: where every piece starts and ends, and how thick it is. Pieces follow their parent. */
interface Wood {
  at: Vec[];
  parent: number[];
  thick: number[];
}

/**
 * Space colonisation: points spread through the crown each pull at the nearest twig until one
 * arrives. It gives a tree the shape it is asked for, and no two branches cross.
 */
function branch(g: Growth, goals: Vec[], fork: number): Wood {
  const { h, rand, stems } = g;
  const at: Vec[] = [];
  const parent: number[] = [];
  const kids: number[] = [];
  const grow = (p: Vec, from: number) => {
    at.push(p);
    parent.push(from);
    kids.push(0);
    if (from >= 0) kids[from] = (kids[from] ?? 0) + 1;
    return at.length - 1;
  };
  const root = grow([0, 0, 0], -1);
  for (let k = 0; k < stems; k += 1) {
    const lean = stems > 1 ? 0.55 : 0.06 * (rand() - 0.5);
    const [x, y] = [Math.cos(k * GOLD) * lean, Math.sin(k * GOLD) * lean];
    let last = root;
    for (let z = STEP; z < Math.max(fork + (h - fork) * 0.12, STEP * 2); z += STEP) {
      last = grow([x * z + 0.012 * Math.sin(z * 9 + k), y * z + 0.012 * Math.cos(z * 7 + k), z], last);
    }
  }
  const nearest = new Int32Array(goals.length);
  const gap = new Float32Array(goals.length).fill(Infinity);
  let open = goals.map((_, k) => k);
  let seen = 0;
  for (let round = 0; round < 70 && open.length; round += 1) {
    for (const k of open) {
      const [x, y, z] = goals[k] ?? at[0] ?? [0, 0, 0];
      for (let i = seen; i < at.length; i += 1) {
        const q = at[i];
        if (!q) continue;
        const d = (x - q[0]) ** 2 + (y - q[1]) ** 2 + (z - q[2]) ** 2;
        if (d < (gap[k] ?? 0)) [gap[k], nearest[k]] = [d, i];
      }
    }
    seen = at.length;
    open = open.filter((k) => (gap[k] ?? 0) > (STEP * 1.3) ** 2);
    const pull = new Map<number, Vec>();
    for (const k of open) {
      const [i, goal] = [nearest[k] ?? 0, goals[k]];
      const from = at[i];
      if (goal && from) pull.set(i, add(pull.get(i) ?? [0, 0, 0], unit(add(goal, from, -1))));
    }
    for (const [i, way] of pull) {
      const from = at[i];
      if (!from || (kids[i] ?? 0) > 3) continue;
      grow(add(from, unit(add(add(unit(way), off(rand, 0.3)), [0, 0, 0.06])), STEP), i);
    }
  }
  // The wood of all twigs adds up to that of the limb they come from.
  const load = at.map(() => 0);
  for (let i = at.length - 1; i > 0; i -= 1) {
    load[i] = load[i] || 1;
    const from = parent[i] ?? 0;
    load[from] = (load[from] ?? 0) + (load[i] ?? 0);
  }
  const whole = Math.sqrt(Math.max(...load.slice(1), 1));
  return { at, parent, thick: load.map((n) => Math.max(0.0035, (g.thick * Math.sqrt(n)) / whole)) };
}

/** A tree or a woody shrub. Returns where flowers and fruit may hang. */
export function growTree(g: Growth): Place[] {
  const { m, h, rand, dressed, shape } = g;
  const fork = h * g.clear;
  const crown = h - fork;
  const wide = OUTLINE[g.stems > 1 ? 'shrub' : shape] ?? round;
  const hangs = shape === 'weeping';

  // Leaves come in clouds with air between them.
  const clouds = Array.from({ length: 17 }, (_, i) => {
    const t = 0.1 + 0.8 * ((i + 0.5) / 17);
    const r = 0.3 + 0.12 * rand();
    const out = Math.max(0, wide(t) - r * 0.75) * (i % 4 === 3 ? 0.25 : 0.8 + 0.2 * rand());
    const angle = i * GOLD + rand() * 0.6;
    return { at: [Math.cos(angle) * out, Math.sin(angle) * out, fork + crown * t] as Vec, r };
  });
  const goals = clouds
    .flatMap(({ at, r }) => Array.from({ length: 42 }, () => add(at, unit(off(rand, 1)), r * rand() ** 0.45)))
    .filter(([x, y, z]) => z > fork * 0.85 && z < h * 0.985 && Math.hypot(x, y) < 0.96);
  const wood = branch(g, goals, fork);

  for (let i = 1; i < wood.at.length; i += 1) {
    const from = wood.parent[i] ?? 0;
    const [a, b] = [wood.at[from], wood.at[i]];
    const [below, own] = [wood.thick[from] ?? 0, wood.thick[i] ?? 0];
    if (!a || !b || (own < 0.0045 && dressed > 0.6 && i % 2)) continue; // hidden among the leaves
    const isSame = own > below * 0.75; // the limb goes on; otherwise it is a branch that leaves it
    const foot = (isSame ? below : Math.min(below, own * 1.35)) * (from === 0 && g.stems === 1 ? 1.35 : 1);
    // A fine mesh doubles the sides: 8, 5 or 3.
    m.limb(a, b, foot, own, own < 0.01 ? mix(g.bark, g.dark, 0.3) : g.bark, own > 0.03 ? 4 : own > 0.012 ? 2.5 : 1.5);
  }

  const middle: Vec = [0, 0, fork + crown * 0.42];
  /** 0 deep inside, 1 on the outside of its cloud and of the crown. */
  const openness = (p: Vec): number => {
    const [x, y, z] = p;
    let own = 1;
    for (const { at, r } of clouds) own = Math.min(own, ((x - at[0]) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2) / (r * 1.25) ** 2);
    const whole = Math.min(1, x * x + y * y + (((z - middle[2]) / crown) * 1.9) ** 2);
    return Math.min(1, 0.55 * Math.sqrt(whole) + 0.55 * Math.sqrt(own));
  };
  const twigs = wood.at.filter((at, i) => i > 0 && (wood.thick[i] ?? 1) < 0.014 && at[2] > fork * 0.9);
  if (!twigs.length) return [];
  if (dressed < 0.3) {
    // Without leaves one sees the finest twigs, too.
    for (const at of twigs) {
      for (let k = 0; k < 2; k += 1) m.limb(at, add(at, add(unit(add(at, middle, -1)), off(rand, 1.8)), 0.09), 0.0045, 0, g.bark, 1.5);
    }
  }
  const total = Math.round(g.leaves * dressed);
  const deep = shade(g.dark, 0.62);
  for (let k = 0; k < total; k += 1) {
    const twig = twigs[k % twigs.length] ?? middle;
    let at = add(twig, off(rand, 0.17));
    // A willow: its leaves run down in curtains.
    if (hangs) at = [at[0], at[1], at[2] - rand() ** 4 * Math.max(0, at[2] - h * 0.06) * 0.9];
    const lift = rand();
    if (Math.hypot(at[0], at[1]) > 1.05 || at[2] > h) continue;
    const out = unit(add(add(at, middle, -1), [0, 0, 0.25]));
    const towards: Vec = hangs ? [out[0] * 0.3, out[1] * 0.3, -1] : add(add(out, off(rand, 1.7)), [0, 0, -0.25]);
    const facing = unit(add(add(out, off(rand, 1.1)), [0, 0, 0.35]));
    const s = openness(at);
    const color = s < 0.5 ? mix(deep, g.green, s * 2) : mix(g.green, g.light, (s - 0.5) * 1.5 * (0.5 + lift));
    const length = g.leaf * (0.75 + 0.5 * rand());
    m.card(at, towards, facing, hangs ? length * 1.3 : length, hangs ? length * 0.3 : length * 0.8, color, 0.88 + 0.24 * rand());
  }
  return twigs.filter((at) => openness(at) > 0.62).map((at) => ({ at, out: unit(add(add(at, middle, -1), [0, 0, 0.3])) }));
}

/** A spruce or a thuja: whorls of branches, each a feather of needles. */
export function growConifer(g: Growth): void {
  const { m, h, rand } = g;
  const isSlim = g.shape === 'conical';
  m.limb([0, 0, 0], [0, 0, h * 0.97], g.thick, 0.008, g.bark, 4);
  const whorls = 32;
  const foot = isSlim ? 0.03 : 0.07;
  const arms = 9;
  // Along the branches lie as many sprays as the budget of leaves allows.
  const sprays = Math.max(4, g.leaves / (whorls * arms * 0.55));
  const size = Math.max(1, Math.sqrt(15 / sprays));
  for (let i = 0; i < whorls; i += 1) {
    const t = i / whorls;
    const z = h * (foot + (0.97 - foot) * t);
    const wide = isSlim ? Math.sin(Math.PI * (0.22 + 0.76 * t)) ** 0.8 : (1 - t) ** 0.85;
    const reach = Math.max(0.05, wide * (0.88 + 0.12 * rand()));
    for (let k = 0; k < arms; k += 1) {
      const angle = i * 0.9 + (k / arms) * TURN + 0.3 * rand();
      const out: Vec = [Math.cos(angle), Math.sin(angle), 0];
      const length = reach * (0.86 + 0.14 * rand());
      const tip: Vec = [out[0] * length, out[1] * length, Math.min(h, Math.max(0.03, z + reach * (isSlim ? 0.5 : -0.32)))];
      m.limb([0, 0, z], tip, 0.012, 0.003, g.bark, 1.5);
      const n = Math.max(2, Math.round(sprays * (0.35 + 0.65 * reach)));
      for (let j = 0; j < n; j += 1) {
        const s = 0.18 + 0.82 * (j / n);
        const at: Vec = [tip[0] * s, tip[1] * s, z + (tip[2] - z) * s * s];
        const side = j % 2 ? 0.8 : -0.8;
        const towards: Vec = [out[0] * 0.8 - out[1] * side, out[1] * 0.8 + out[0] * side, (isSlim ? 0.5 : -0.28) + 0.2 * rand()];
        const color = mix(shade(g.dark, 0.75), g.light, 0.1 + 0.75 * s * s * (0.6 + 0.5 * rand()));
        const facing = unit([out[0], out[1], 0.9 + 0.4 * rand()]);
        m.card(at, towards, facing, (0.1 + 0.17 * reach * (1.25 - s)) * size, 0.085 * size, color);
      }
    }
  }
}

/** Clothes the outside of soft plants in leaves; what lies under them is dark. */
export function clothe(g: Tones & Pick<Growth, 'm' | 'h' | 'leaves' | 'leaf' | 'rand'>, clouds: Cloud[]): void {
  const { m, h, rand } = g;
  const areaOf = ({ rx, rz }: Cloud) => rx * (rx + rz);
  const area = clouds.reduce((sum, cloud) => sum + areaOf(cloud), 0);
  const deep = shade(g.dark, 0.5);
  // On a tall slim plant the same leaves have more to cover, so they are bigger.
  const leaf = g.leaf * Math.min(1.7, Math.max(1, Math.sqrt((12 * area) / (g.leaves * g.leaf ** 2))));
  for (const cloud of clouds) {
    m.ball(cloud.at, cloud.rx * 0.76, cloud.rz * 0.76, deep, { lumps: 0.12, seed: cloud.at[0] * 9 });
    const own = Math.round((g.leaves * areaOf(cloud)) / area);
    for (let k = 0; k < own; k += 1) {
      const out = unit(add(off(rand, 1), [0, 0, 0.12]));
      const depth = 0.8 + 0.24 * rand();
      const at: Vec = [cloud.at[0] + out[0] * cloud.rx * depth, cloud.at[1] + out[1] * cloud.rx * depth, Math.max(0.02, cloud.at[2] + out[2] * cloud.rz * depth)];
      const isBuried = clouds.some((other) => {
        if (other === cloud) return false;
        const [x, y, z] = add(at, other.at, -1);
        return (x * x + y * y) / other.rx ** 2 + (z * z) / other.rz ** 2 < 0.55;
      });
      if (isBuried || at[2] > h || Math.hypot(at[0], at[1]) > 1.08) continue;
      const s = Math.min(1, Math.max(0, (depth - 0.8) * 1.8 + 0.6 * (at[2] / h)));
      const color = s < 0.5 ? mix(deep, g.green, 0.35 + s * 1.3) : mix(g.green, g.light, (s - 0.5) * 2 * rand());
      const length = leaf * (0.75 + 0.5 * rand());
      m.card(at, add(add(out, off(rand, 1.5)), [0, 0, 0.1]), unit(add(add(out, off(rand, 0.8)), [0, 0, 0.35])), length, length * 0.62, color, 0.88 + 0.24 * rand());
    }
  }
}

/** Clothes a clipped hedge: its sides and its top. `ring` runs once around it. */
export function clotheBlock(
  g: Tones & Pick<Growth, 'm' | 'leaves' | 'leaf' | 'rand'>, ring: Point[], z0: number, top: number,
): void {
  const { m, rand } = g;
  const [xs, ys] = [ring.map((p) => p.x), ring.map((p) => p.y)];
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const middle = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const inner = ring.map((p) => {
    const away = Math.hypot(p.x - middle.x, p.y - middle.y) || 1;
    const k = Math.max(0.5, 1 - (g.leaf * 0.5) / away);
    return { x: middle.x + (p.x - middle.x) * k, y: middle.y + (p.y - middle.y) * k };
  });
  const deep = shade(g.dark, 0.6);
  m.prism(inner, z0, top - g.leaf * 0.35, deep);
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const out: Vec = [(b.y - a.y) / length, (a.x - b.x) / length, 0];
    const isOut = (a.x + b.x) / 2 - middle.x === 0 ? 1 : Math.sign(out[0] * ((a.x + b.x) / 2 - middle.x) + out[1] * ((a.y + b.y) / 2 - middle.y)) || 1;
    return { a, b, length, out: [out[0] * isOut, out[1] * isOut, 0] as Vec };
  });
  const round = edges.reduce((sum, { length }) => sum + length, 0);
  const areas = [...edges.map(({ length }) => length * (top - z0)), (maxX - minX) * (maxY - minY)];
  const area = areas.reduce((sum, a) => sum + a, 0);
  const put = (at: Vec, out: Vec, s: number) => {
    const color = mix(mix(deep, g.green, 0.4 + 0.6 * s), g.light, s * 0.6 * rand());
    const length = g.leaf * (0.75 + 0.5 * rand());
    m.card([at[0], at[1], Math.max(at[2], z0 + length * 0.5)], add(out, off(rand, 1.6)), unit(add(add(out, off(rand, 0.8)), [0, 0, 0.3])), length, length * 0.62, color, 0.88 + 0.24 * rand());
  };
  if (!round || !area) return;
  edges.forEach(({ a, b, out }, i) => {
    for (let k = 0; k < (g.leaves * (areas[i] ?? 0)) / area; k += 1) {
      const [t, s] = [rand(), rand()];
      const depth = -g.leaf * 0.6 * rand();
      put([a.x + (b.x - a.x) * t + out[0] * depth, a.y + (b.y - a.y) * t + out[1] * depth, z0 + (top - z0) * s * 0.97], out, 0.3 + 0.6 * s);
    }
  });
  const isInside = (x: number, y: number) => {
    let is = false;
    for (const { a, b } of edges) if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) is = !is;
    return is;
  };
  for (let k = 0; k < (g.leaves * (areas.at(-1) ?? 0)) / area; k += 1) {
    const [x, y] = [minX + (maxX - minX) * rand(), minY + (maxY - minY) * rand()];
    if (isInside(x, y)) put([x, y, top - g.leaf * (0.35 + 0.35 * rand())], [0, 0, 1], 0.7 + 0.3 * rand());
  }
}
