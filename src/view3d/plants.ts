/**
 * The plant forms: few triangles, but each kind told apart at a glance. A plant is built in
 * its own measure: its radius is 1, its height `h`. The desktop's table decides which form,
 * colours, flowers and fruit a species has; this file decides how a form is drawn.
 */
import { Color } from 'three';
import { type Cloud, clothe, clotheBlock, growConifer, growTree, type Place } from './foliage';
import { type Look, palettes, type Season } from './looks';
import { add, Mesh, mix, shade, type Vec } from './mesh';

interface Plant {
  m: Mesh;
  h: number;
  look: Look;
  season: Season;
  /** Dark, middle and light green (or whatever the season makes of it). */
  dark: Color;
  green: Color;
  light: Color;
  bark: Color;
  rand: () => number;
  /** The desktop's colours are for sunlight; the plain view is a little paler than that. */
  soft: (color: string, share?: number) => Color;
  /** How many leaves a leafy form gets on the finer levels, and how long they are. */
  leaves: number;
  leaf: number;
}

const TURN = 2 * Math.PI;
/** The golden angle: whatever is turned by it never lines up. */
const GOLD = Math.PI * (3 - Math.sqrt(5));
const CREAM = new Color('#f3eedd');
const WHITE = new Color('#ffffff');
const WOOD = new Color('#b79a78');
const paler = (by: number) => (color: string, share = 0.2) => new Color(color).lerp(CREAM, share * by);
/** Petals catch more light than leaves. */
const petal = (color: string) => new Color(color).lerp(WHITE, 0.14).multiplyScalar(1.12);

const around = (angle: number, r: number, z: number): Vec => [r * Math.cos(angle), r * Math.sin(angle), z];
const isIn = (weight: number) => weight > 0.35;
/** The desktop's colour for stems that are not wood. */
const HERB = '#46601f';

/** Always the same numbers for the same seed, so a garden looks the same every time. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** About `n` places spread over the outside of the clouds, none of them inside another. */
function outside(clouds: Cloud[], n: number, from = -0.3): Place[] {
  const all = clouds.flatMap((cloud, k) => {
    const own = Math.ceil((n * 2.2) / clouds.length);
    return Array.from({ length: own }, (_, i): Place => {
      const z = from + ((i + 0.5) / own) * (0.97 - from);
      const out = around(i * GOLD + k * 1.7, Math.sqrt(1 - z * z), z);
      return { at: add(cloud.at, [out[0] * cloud.rx, out[1] * cloud.rx, out[2] * cloud.rz]), out };
    }).filter(({ at }) =>
      clouds.every((other) => {
        if (other === cloud) return true;
        const [x, y, z] = add(at, other.at, -1);
        return (x * x + y * y) / other.rx ** 2 + (z * z) / other.rz ** 2 > 0.98;
      }),
    );
  });
  const step = Math.max(1, all.length / n);
  return Array.from({ length: Math.min(n, all.length) }, (_, i) => all[Math.floor(i * step)]).filter((place) => place !== undefined);
}

// --- flowers and fruit ---------------------------------------------------------------

function flowerAt(p: Plant, at: Vec, size: number, facing: Vec = [0, 0, 1], isTiny = false): void {
  const { flower } = p.look;
  if (!flower) return;
  const [color, light] = [petal(flower.color), petal(flower.light)];
  if (flower.kind === 'cluster') {
    // Fine shapes have enough corners as a bead.
    if (p.m.isFine) return p.m.bead(at, size, mix(color, light, 0.45), size * 0.85);
    return p.m.ball(at, size, size * 0.85, mix(color, light, 0.45));
  }
  if (flower.kind === 'puff') return p.m.bead(at, size * 0.55, mix(color, light, 0.3), size * 1.7);
  if (flower.kind === 'umbel') return p.m.plate(at, size, mix(color, light, 0.3), { sides: 6, cup: 0.18, facing });
  const petals = Math.min(flower.petals ?? 5, 10);
  p.m.plate(at, size, color, { sides: petals, teeth: 0.45, cup: 0.22, facing });
  if (isTiny) return; // one of hundreds: nobody sees its eye
  if (flower.double) {
    p.m.plate(add(at, facing, size * 0.1), size * 0.62, light, { sides: petals, teeth: 0.4, cup: 0.4, facing });
  }
  p.m.bead(add(at, facing, size * 0.16), size * 0.22, p.soft(flower.eye ?? '#e8c34a', 0.1));
}

function fruitAt(p: Plant, at: Vec, size: number): void {
  const { fruit, pods } = p.look;
  if (fruit) {
    const color = p.soft(fruit.color, 0.08);
    const long = { pear: 1.45, lemon: 1.3, eggplant: 1.8, butternut: 1.5, plum: 1.25, fig: 1.25 }[fruit.kind] ?? 1;
    if (fruit.kind === 'grape') {
      for (let i = 0; i < 3; i += 1) p.m.bead(add(at, [0, 0, -i * size * 0.8]), size * (1 - i * 0.25), color);
    } else if (fruit.small) p.m.bead(at, size, color);
    else p.m.ball(at, size, size * long, color);
  } else if (pods) {
    p.m.limb(add(at, [0, 0, size]), add(at, [size * 0.3, 0, -size * 2.2]), size * 0.42, size * 0.2, p.soft(pods.color, 0.05), 4);
  }
}

/** What a crown or a bush carries on its outside this month. */
function carry(p: Plant, clouds: Cloud[], o: { flower: number; fruit: number; more?: number }): void {
  const { look, season } = p;
  const more = o.more ?? 1;
  if (look.flower && isIn(season.bloom)) {
    const n = Math.round((look.flower.kind === 'star' ? 16 + look.flower.n : 8 + look.flower.n) * more);
    for (const { at, out } of outside(clouds, n)) flowerAt(p, add(at, out, 0.02), o.flower * (0.85 + 0.3 * p.rand()), out);
  }
  if ((look.fruit || look.pods) && isIn(season.ripe)) {
    const n = Math.round((look.fruit?.small ? 34 : 14) * more);
    for (const { at, out } of outside(clouds, n, -0.6)) {
      fruitAt(p, add(at, out, 0.02), o.fruit * (look.fruit?.small ? 0.6 : 1));
    }
  }
}

// --- trees ---------------------------------------------------------------------------

/** Bare limbs that fill the crown; `spread` 0 grows straight up, 1 far out. */
function branches(p: Plant, from: Vec, top: number, spread: number, thick: number, n = 6): Vec[] {
  const tips: Vec[] = [];
  const rise = top - from[2];
  p.m.limb(from, [0, 0, from[2] + rise * 0.7], thick, thick * 0.35, p.bark, 5);
  for (let i = 0; i < n; i += 1) {
    const angle = i * GOLD + p.rand() * 0.4;
    const start: Vec = [0, 0, from[2] + rise * (0.04 + 0.4 * (i / n))];
    const end = around(angle, spread * (0.72 + 0.2 * p.rand()), from[2] + rise * (0.5 + 0.38 * (i / n)));
    p.m.limb(start, end, thick * 0.55, thick * 0.2, p.bark, 4);
    tips.push(end);
    for (const side of [-0.55, 0.5]) {
      const middle = mixVec(start, end, 0.55);
      const twig = add(around(angle + side, spread * 0.85, 0), [0, 0, end[2] + rise * 0.1 * p.rand()]);
      p.m.limb(middle, twig, thick * 0.24, 0, p.bark, 3);
      tips.push(twig);
    }
  }
  return tips;
}
const mixVec = (a: Vec, b: Vec, t: number): Vec => add(a, add(b, a, -1), t);

/** Flowers and fruit in a grown crown: many and small, where the plain one has few and big. */
function hang(p: Plant, places: Place[]): void {
  const { look, season, rand, leaf } = p;
  if (!places.length) return;
  const some = (n: number, put: (at: Vec, out: Vec) => void) => {
    for (let i = 0; i < n; i += 1) {
      const { at, out } = places[Math.floor(rand() * places.length)] ?? { at: [0, 0, 0], out: [0, 0, 1] };
      put(add(at, [rand() - 0.5, rand() - 0.5, rand() - 0.5], 0.1), out);
    }
  };
  // They follow the leaves, but not all the way: on a big tree one could not see them.
  const size = Math.sqrt(leaf / 0.09);
  if (look.flower && isIn(season.bloom)) {
    const isBig = look.flower.kind === 'cluster' || look.flower.kind === 'umbel';
    // On bare wood there is nothing else to see: the whole crown is blossom.
    const n = (isBig ? 110 : 340) * (look.onWood ? 2.5 : 1);
    some(Math.round(n / size), (at, out) => flowerAt(p, add(at, out, 0.05), (isBig ? 0.075 : 0.045) * size * (0.8 + 0.4 * rand()), out, true));
  }
  if ((look.fruit || look.pods) && isIn(season.ripe)) {
    const isSmall = look.fruit?.small ?? false;
    some(Math.round((isSmall ? 200 : 75) / size), (at, out) => fruitAt(p, add(add(at, out, 0.05), [0, 0, -0.05]), (isSmall ? 0.02 : 0.04) * size));
  }
}

/** A handful of leaves; in the plain view one lump. */
function clump(p: Plant, at: Vec, rx: number, rz: number, color: Color, lumps: number, seed: number): void {
  const { m, rand } = p;
  if (!m.isFine) return m.ball(at, rx, rz, color, { lumps, seed });
  for (let k = 0; k < 9; k += 1) {
    const out: Vec = [rand() - 0.5, rand() - 0.5, rand() - 0.5];
    const facing: Vec = [out[0], out[1], 0.5];
    m.card([at[0] + out[0] * rx, at[1] + out[1] * rx, at[2] + out[2] * rz], out, facing, rx * 1.1, rx * 0.85, color, 0.75 + 0.4 * rand());
  }
}

function canopy(p: Plant): void {
  const { m, h, look, season, rand } = p;
  const shape = look.shape;
  const thick = Math.min(0.11, 0.035 * h + 0.03);
  const clear = { columnar: 0.12, vase: 0.16, weeping: 0.3, spreading: 0.3, pyramidal: 0.2 }[shape] ?? 0.28;
  const fork = h * Math.max(clear, Math.min(look.trunk ?? 0, 0.34));
  const isBare = season.leaves < 0.12 || (look.onWood === true && isIn(season.bloom) && season.leaves < 0.5);
  if (m.isFine) return hang(p, growTree({ ...p, shape, clear: fork / h, thick, stems: 1, dressed: isBare ? 0 : season.leaves }));
  const foot: Vec = [0, 0, fork];
  m.limb([0, 0, 0], foot, thick * 1.35, thick, p.bark, 7);

  const spread = { columnar: 0.55, pyramidal: 0.7, oval: 0.72 }[shape] ?? 0.92;
  if (isBare || season.leaves < 0.6 || shape === 'vase') {
    const tips = branches(p, foot, h, spread, thick * 0.8, shape === 'vase' ? 7 : 6);
    if (isBare && isIn(season.bloom)) {
      // Blossom on bare wood: a magnolia, a cherry.
      for (const tip of tips) {
        flowerAt(p, tip, 0.17, [0, 0, 1]);
        flowerAt(p, add(tip, [0.12 * (rand() - 0.5), 0.2 * (rand() - 0.5), -0.1]), 0.13, tip);
      }
    }
  } else m.limb(foot, [0, 0, fork + (h - fork) * 0.5], thick, thick * 0.4, p.bark, 5);

  const size = Math.sqrt(season.leaves);
  if (size < 0.2) return;
  const crown = h - fork;
  /** One cloud of leaves: middle and half sizes; `z` counts from the fork, 0..1. */
  const clouds: Cloud[] = [];
  const cloud = (angle: number, out: number, z: number, rx: number, rz: number, color = p.green) => {
    const own = { at: around(angle, out, fork + crown * z), rx: rx * size, rz: crown * rz * size };
    clouds.push(own);
    m.ball(own.at, own.rx, own.rz, color, { fine: rx > 0.3, lumps: look.frilly ? 0.16 : 0.09, seed: angle * 7 + z * 11 });
  };
  const ring = (n: number, out: number, z: number, rx: number, rz: number, color?: Color, turn = 0) => {
    for (let i = 0; i < n; i += 1) {
      cloud(turn + (i / n) * TURN, out, z + 0.06 * (rand() - 0.5), rx, rz, color ?? (i % 2 ? p.green : mix(p.green, p.light, 0.4)));
    }
  };
  const tipOver = (): void => {
    // A willow: a wide dome, and curtains that hang nearly to the ground.
    cloud(0, 0, 0.74, 0.56, 0.26, p.light);
    ring(6, 0.46, 0.66, 0.4, 0.22);
    for (let i = 0; i < 46; i += 1) {
      const angle = i * GOLD;
      const out = 0.6 + 0.38 * ((i % 5) / 4);
      const from = fork + crown * (0.76 - 0.16 * out);
      const end = h * (0.05 + 0.2 * rand());
      const color = i % 3 ? p.green : p.light;
      const at = (side: number, r: number, z: number) => around(angle + side, r, z);
      const [a, b, c, d] = [at(-0.13, out * 0.8, from), at(0.13, out * 0.8, from), at(0.1, out, (from * 2 + end) / 3), at(-0.1, out, (from * 2 + end) / 3)];
      m.quad(a, b, c, d, color);
      m.tri(d, c, at(0, out * 1.03, end), shade(color, 0.9));
    }
  };
  switch (shape) {
    case 'columnar':
      cloud(0, 0, 0.42, 0.86, 0.46);
      cloud(1, 0.1, 0.72, 0.6, 0.3, p.light);
      break;
    case 'pyramidal':
      ring(4, 0.42, 0.22, 0.56, 0.24);
      ring(3, 0.24, 0.5, 0.5, 0.24, undefined, 0.6);
      cloud(0, 0, 0.8, 0.36, 0.22, p.light);
      break;
    case 'oval':
      ring(4, 0.36, 0.36, 0.56, 0.3);
      ring(3, 0.24, 0.62, 0.5, 0.28, undefined, 0.5);
      cloud(0, 0, 0.8, 0.44, 0.22, p.light);
      break;
    case 'spreading':
      ring(6, 0.62, 0.46, 0.4, 0.27);
      ring(3, 0.28, 0.72, 0.46, 0.26, p.light, 0.4);
      break;
    case 'vase':
      ring(6, 0.6, 0.7, 0.36, 0.2);
      cloud(0, 0, 0.82, 0.4, 0.18, p.light);
      break;
    case 'weeping':
      tipOver();
      break;
    default:
      cloud(0, 0, 0.5, 0.8, 0.48);
      ring(5, 0.5, 0.44, 0.48, 0.3);
      cloud(0.5, 0.15, 0.74, 0.5, 0.26, p.light);
  }
  if (isBare) return;
  carry(p, clouds, { flower: 0.14, fruit: 0.1, more: 2 });
}

function conifer(p: Plant): void {
  const { m, h, look } = p;
  const thick = Math.min(0.11, 0.02 * h + 0.03);
  if (m.isFine && look.shape === 'umbrella') {
    growTree({ ...p, shape: 'umbrella', clear: 0.56, thick, stems: 1, dressed: 1 });
    return;
  }
  if (m.isFine) return growConifer({ ...p, shape: look.shape, clear: 0, thick, stems: 1, dressed: 1 });
  if (look.shape === 'umbrella') {
    // A pine: a long bare trunk, its needles in flat clouds at the top.
    m.limb([0, 0, 0], [0.06, 0, h * 0.6], 0.12, 0.09, p.bark, 6);
    m.limb([0.06, 0, h * 0.6], [0, 0.04, h * 0.9], 0.09, 0.04, p.bark, 5);
    for (let i = 0; i < 7; i += 1) {
      const z = h * (0.58 + 0.05 * i);
      const end = around(i * GOLD, 0.56 - 0.05 * i, z + h * 0.04);
      m.limb([0.04, 0, z - h * 0.05], end, 0.05, 0.02, p.bark, 4);
      m.ball(end, 0.48 - 0.02 * i, h * 0.05, i % 2 ? p.green : p.light, { fine: true, lumps: 0.12, seed: i });
    }
    m.ball([0, 0, h * 0.93], 0.52, h * 0.07, p.light, { fine: true, lumps: 0.1, seed: 9 });
    return;
  }
  const isSlim = look.shape === 'conical';
  m.limb([0, 0, 0], [0, 0, h * 0.2], 0.08, 0.07, p.bark, 6);
  const tiers = isSlim ? 4 : 7;
  for (let i = 0; i < tiers; i += 1) {
    const t = i / tiers;
    const r = isSlim ? 0.98 * (1 - t * 0.72) : 1 - t * 0.86;
    const top = h * (isSlim ? 0.5 + 0.5 * ((i + 1) / tiers) : 0.3 + 0.7 * ((i + 1) / tiers));
    const drop = isSlim ? h * 0.5 : h * (0.27 - 0.1 * t);
    m.skirt([0, 0, Math.min(top, h)], r, Math.min(drop, top - h * 0.04), mix(p.dark, p.light, 0.25 + 0.5 * t), isSlim ? 9 : 10, isSlim ? 0.1 : 0.24, i * 0.7);
  }
}

function palm(p: Plant): void {
  const { m, h } = p;
  const top: Vec = [0.08, 0, h * 0.78];
  for (let i = 0; i < 5; i += 1) {
    const [a, b] = [i / 5, (i + 1) / 5];
    m.limb([0.08 * a * a, 0, top[2] * a], [0.08 * b * b, 0, top[2] * b], 0.13, 0.09, i % 2 ? p.bark : shade(p.bark, 1.15), 7);
  }
  for (let i = 0; i < 17; i += 1) {
    const isInner = i > 10;
    m.leaf(top, (i / (isInner ? 6 : 11)) * TURN + (isInner ? 0.4 : 0), {
      length: isInner ? 0.9 : 1.3, width: 0.34, rise: isInner ? 0.85 : 0.5, sag: isInner ? 0.7 : 0.95,
      color: i % 2 ? p.green : p.light, fold: -0.5, widest: 0.4, steps: 5,
    });
  }
}

function bamboo(p: Plant): void {
  const { m, h, rand } = p;
  const cane = mix(p.light, p.soft('#c9cf72'), 0.55);
  for (let i = 0; i < 11; i += 1) {
    const foot = around(i * GOLD, 0.55 * Math.sqrt(i / 11), 0);
    const tall = h * (0.72 + 0.28 * rand());
    const tip: Vec = [foot[0] * 1.7, foot[1] * 1.7, tall];
    m.limb(foot, tip, 0.045, 0.02, i % 2 ? cane : shade(cane, 0.9), 4);
    for (let k = 0; k < 4; k += 1) {
      const at = mixVec(foot, tip, 0.42 + 0.17 * k);
      for (const side of [0, 2.2, 4.1]) {
        m.leaf(at, side + k * 1.3 + i, { length: 0.42, width: 0.11, rise: 0.35, sag: 0.75, color: k % 2 ? p.green : p.light, steps: 2 });
      }
    }
  }
}

/** Clipped: a block with softened edges. */
function hedge(p: Plant): void {
  const { m, h } = p;
  if (m.isFine) {
    const side = 0.86;
    return clotheBlock(p, [{ x: -side, y: -side }, { x: side, y: -side }, { x: side, y: side }, { x: -side, y: side }], 0, h);
  }
  const ring = (r: number, z: number): Vec[] =>
    Array.from({ length: 12 }, (_, i) => {
      const t = (i / 12) * TURN + TURN / 24;
      const k = r / Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t))) ** 0.8;
      return around(t, k * 0.86, z);
    });
  const levels = [ring(0.93, 0), ring(1, h * 0.12), ring(1, h * 0.88), ring(0.88, h)];
  levels.slice(1).forEach((upper, k) => {
    const lower = levels[k] ?? upper;
    upper.forEach((c, i) => {
      const [d, a, b] = [upper[(i + 1) % 12] ?? c, lower[i] ?? c, lower[(i + 1) % 12] ?? c];
      m.quad(a, b, d, c, k === 2 ? p.light : i % 2 ? p.green : mix(p.green, p.dark, 0.2));
    });
  });
  const top = levels[3] ?? [];
  top.forEach((a, i) => m.tri(a, top[(i + 1) % 12] ?? a, [0, 0, h * 1.01], i % 2 ? p.light : mix(p.light, p.green, 0.3)));
}

// --- shrubs, herbs and flowers ----------------------------------------------------------

/** A bush: clouds down to the ground. The default of everything leafy. */
function mound(p: Plant): void {
  const { m, h, look, season, rand } = p;
  if (look.shape === 'upright') return spikes(p);
  // A tall slim flower is stems with heads, not a bush: zinnia, aster, coneflower.
  const isHerb = look.bark === HERB;
  if (isHerb && h > 2.4 && (look.flower?.kind === 'star' || look.flower?.kind === 'cluster')) return bouquet(p);
  const isClipped = !look.flower && !look.fruit && !look.autumn;
  if (m.isFine && !isHerb && !isClipped && p.leaves > BRANCHED) {
    const dressed = look.onWood && isIn(season.bloom) ? 0 : look.autumn ? season.leaves : 1;
    return hang(p, growTree({ ...p, shape: 'shrub', clear: 0.04, thick: 0.045, stems: 5, dressed }));
  }
  const size = look.autumn ? Math.sqrt(season.leaves) : 1;
  const isBare = size < 0.45 || (look.onWood === true && isIn(season.bloom));
  if (isBare) {
    for (let i = 0; i < 12; i += 1) {
      const tip = around(i * GOLD, 0.35 + 0.55 * rand(), h * (0.7 + 0.28 * rand()));
      m.limb(around(i * GOLD, 0.08, 0), tip, 0.035, 0, p.bark, 3);
      if (!isIn(season.bloom)) continue;
      // Forsythia: yellow rods before the leaves.
      for (const t of [0.5, 0.68, 0.84, 1]) flowerAt(p, mixVec(around(i * GOLD, 0.08, 0), tip, t), 0.12, around(i + t * 9, 1, 0.8));
    }
  }
  if (size < 0.2 || (isBare && isIn(season.bloom))) return;
  if (isHerb) return leafy(p);
  const clouds: Cloud[] = [];
  const cloud = (at: Vec, rx: number, rz: number, color: Color) => {
    clouds.push({ at, rx, rz });
    if (!m.isFine) m.ball(at, rx, rz, color, { fine: true, lumps: look.frilly ? 0.2 : 0.09, seed: at[0] * 9 + at[2] });
  };
  if (isClipped && m.isFine) return clothe(p, [{ at: [0, 0, h * 0.5], rx: 0.95, rz: h * 0.5 }]);
  if (isClipped) {
    m.ball([0, 0, h * 0.5], 0.97, h * 0.5, p.green, { fine: true, lumps: 0.025 }); // box, clipped round
  } else {
    // Many small clouds, wide at the foot: a bush, not a ball.
    for (let i = 0; i < 4; i += 1) m.limb([0, 0, 0], around(i * 1.6, 0.5, h * 0.3), 0.045, 0.03, p.bark, 3);
    for (let i = 0; i < 7; i += 1) {
      const color = i % 2 ? p.green : mix(p.green, p.dark, 0.35);
      cloud(around((i / 7) * TURN + 0.3 * rand(), 0.6, h * (0.3 + 0.1 * rand())), 0.38 * size, h * 0.24 * size, color);
    }
    for (let i = 0; i < 5; i += 1) {
      cloud(around((i / 5) * TURN + 0.4, 0.36, h * (0.6 + 0.08 * rand())), 0.38 * size, h * 0.23 * size, i % 2 ? p.green : mix(p.green, p.light, 0.5));
    }
    cloud([0, 0, h * 0.79], 0.34 * size, h * 0.21 * size, p.light);
  }
  if (m.isFine) clothe(p, clouds);
  carry(p, clouds, { flower: look.flower?.kind === 'cluster' ? 0.22 : 0.17, fruit: 0.11, more: 1.7 });
}

/** Everything soft and low: basil, potatoes, peppers. One sees single leaves. */
function leafy(p: Plant): void {
  const { m, h, look, rand } = p;
  const core: Cloud[] = [
    { at: [0, 0, h * 0.5], rx: 0.56, rz: h * 0.4 },
    ...[0, 1, 2, 3, 4].map((i) => ({ at: around((i / 5) * TURN, 0.45, h * 0.32), rx: 0.38, rz: h * 0.28 })),
  ];
  if (m.isFine) clothe(p, core.map((cloud) => ({ ...cloud, rx: cloud.rx + 0.12, rz: cloud.rz + 0.06 * h })));
  else for (const [i, { at, rx, rz }] of core.entries()) m.ball(at, rx, rz, i ? p.dark : p.green, { lumps: 0.1, seed: i });
  const wide = look.frilly ? 0.3 : 0.24;
  for (const [i, { at, out }] of outside(core, 44, -0.35).entries()) {
    m.leaf(add(at, out, -0.05), Math.atan2(out[1], out[0]) + 0.5 * (rand() - 0.5), {
      length: 0.44, width: wide, rise: 0.25 + 0.6 * Math.max(0, out[2]), sag: 0.35, color: i % 3 === 0 ? p.light : p.green, steps: 2, widest: 0.5,
    });
  }
  const outer = core.map(({ at, rx, rz }) => ({ at: add(at, [0, 0, 0.06]), rx: rx + 0.24, rz: rz + 0.1 * h }));
  carry(p, outer, { flower: look.flower?.kind === 'cluster' ? 0.24 : 0.2, fruit: 0.16 });
}

function bouquet(p: Plant): void {
  const { m, h, season, rand } = p;
  const foot = Array.from({ length: 6 }, (_, i): Cloud => ({ at: around(i * GOLD, 0.42, h * (0.16 + 0.05 * i)), rx: 0.5 - 0.03 * i, rz: h * 0.15 }));
  if (m.isFine) clothe(p, foot);
  else for (const [i, { at, rx, rz }] of foot.entries()) m.ball(at, rx, rz, i % 2 ? p.green : p.light, { lumps: 0.22, seed: i });
  for (let i = 0; i < 9; i += 1) {
    const out = 0.78 * Math.sqrt((i + 0.4) / 9);
    const tip = around(i * GOLD, out, h * (0.98 - 0.22 * out - 0.08 * rand()));
    m.limb(around(i * GOLD, out * 0.35, h * 0.1), tip, 0.03, 0.022, p.light, 3);
    m.leaf(mixVec([0, 0, h * 0.1], tip, 0.72), i * GOLD + 1.5, { length: 0.4, width: 0.17, rise: 0.4, sag: 0.4, color: p.green, steps: 2 });
    if (isIn(season.bloom)) flowerAt(p, tip, 0.29, around(i * GOLD, 0.45 * out, 1));
    else m.bead(tip, 0.07, p.dark);
  }
}

/** Lavender, rosemary: many thin upright stems, in flower with coloured tips. */
function spikes(p: Plant): void {
  const { m, h, look, season, rand } = p;
  if (m.isFine) {
    // Narrow leaves that stand out all around, over a dark heart.
    m.ball([0, 0, h * 0.18], 0.5, h * 0.18, shade(p.dark, 0.7), { lumps: 0.1 });
    for (let i = 0; i < 260; i += 1) {
      const out = Math.sqrt((i + 0.5) / 260);
      const at = around(i * GOLD, 0.5 * out, h * (0.05 + 0.3 * rand() * (1 - 0.5 * out)));
      const towards: Vec = [at[0] * 1.6 + 0.3 * (rand() - 0.5), at[1] * 1.6 + 0.3 * (rand() - 0.5), 1.15 - 0.95 * out + 0.2 * rand()];
      m.card(at, towards, [-at[0], -at[1], 0.6], 0.3 + 0.16 * rand(), 0.06, mix(mix(p.dark, p.green, 0.5), p.light, rand() * 0.8), 0.85 + 0.3 * rand());
    }
  } else m.ball([0, 0, h * 0.24], 0.74, h * 0.26, p.dark, { fine: true, lumps: 0.07 });
  const isBlooming = isIn(season.bloom);
  for (let i = 0; i < 26; i += 1) {
    const out = Math.sqrt((i + 0.5) / 26);
    const foot = around(i * GOLD, 0.35 * out, h * 0.12);
    const tip = around(i * GOLD, 0.95 * out, h * (0.98 - 0.32 * out * out - 0.1 * rand()));
    m.limb(foot, tip, look.flower?.kind === 'puff' ? 0.025 : 0.055, 0.012, i % 2 ? p.green : p.light, 3);
    if (isBlooming && look.flower?.kind === 'puff') flowerAt(p, tip, 0.1);
    else if (isBlooming && i % 2) flowerAt(p, mixVec(foot, tip, 0.8), 0.11, around(i * GOLD, 1, 0.4));
  }
}

function ground(p: Plant): void {
  const { h } = p;
  const clouds = Array.from({ length: 11 }, (_, i): Cloud => ({ at: around(i * GOLD, 0.7 * Math.sqrt(i / 10), h * 0.3), rx: 0.34, rz: h * 0.6 }));
  if (p.m.isFine) clothe(p, clouds);
  else for (const [i, { at, rx, rz }] of clouds.entries()) p.m.ball(at, rx, rz, i % 2 ? p.green : p.light, { lumps: 0.15, seed: i });
  carry(p, clouds, { flower: 0.13, fruit: 0.08 });
}

/** Tepee, clumps of leaves winding up it, and what hangs from them. */
function climber(p: Plant): void {
  const { m, h, look, season, rand } = p;
  const top: Vec = [0, 0, h];
  for (let i = 0; i < 4; i += 1) m.limb(around((i / 4) * TURN + 0.4, 0.82, 0), add(top, around((i / 4) * TURN, -0.1, h * 0.05)), 0.045, 0.04, WOOD, 4);
  const size = look.autumn ? Math.sqrt(season.leaves) : 1;
  const isGrape = look.fruit?.kind === 'grape';
  const n = 24;
  for (let i = 0; i < n; i += 1) {
    const t = (i + 0.3) / n;
    const angle = i * GOLD;
    const out = 0.66 * (1 - t * 0.8);
    const at = around(angle, out, h * (0.05 + 0.88 * t));
    const color = i % 2 ? p.green : p.light;
    if (size > 0.2) {
      clump(p, at, 0.3 * size, h * 0.055 * size, mix(color, p.dark, 0.3), 0.1, i);
      for (const side of [-0.8, 0.8]) m.leaf(at, angle + side, { length: 0.52 * size, width: 0.36 * size, rise: 0.35, sag: 0.75, color, widest: 0.35, steps: 2 });
    }
    const edge = add(at, around(angle, 0.32, 0));
    if (look.flower && isIn(season.bloom)) {
      if (look.flower.kind === 'cluster') {
        // Wisteria hangs down in long bunches.
        m.limb(edge, add(edge, [0, 0, -0.6]), 0.15, 0, petal(i % 2 ? look.flower.color : look.flower.light), 5);
      } else flowerAt(p, add(edge, [0, 0, 0.06]), 0.22, around(angle, 1, 0.5));
    }
    if (isIn(season.ripe) && (i + Math.floor(rand() * 2)) % 2) fruitAt(p, add(edge, [0, 0, -0.1]), isGrape ? 0.14 : 0.13);
  }
}

/** Raspberries: arching canes with leaves and berries along them. */
function cane(p: Plant): void {
  const { m, h, season, rand } = p;
  for (let i = 0; i < 9; i += 1) {
    const angle = i * GOLD;
    const points = [around(angle, 0.12, 0), around(angle, 0.34, h * 0.62), around(angle, 0.62, h * (0.86 + 0.12 * rand())), around(angle, 0.95, h * 0.72)];
    points.slice(1).forEach((b, k) => {
      const a = points[k] ?? b;
      m.limb(a, b, 0.03 - 0.006 * k, 0.024 - 0.006 * k, p.bark, 3);
      if (season.leaves < 0.2) return;
      for (const t of [0.35, 0.8]) {
        const at = mixVec(a, b, t);
        for (const side of [-1.1, 1.1]) m.leaf(at, angle + side + t, { length: 0.34, width: 0.24, rise: 0.4, sag: 0.6, color: (i + k) % 2 ? p.green : p.light, steps: 2 });
        if (isIn(season.ripe) && k) fruitAt(p, add(at, [0.05, 0.05, -0.07]), 0.11);
        if (isIn(season.bloom) && k) flowerAt(p, add(at, [0, 0, 0.05]), 0.09);
      }
    });
  }
}

/** A tomato: a stake, a tall loose plant, heavy red fruit. */
function staked(p: Plant): void {
  const { m, h, season } = p;
  m.limb([0.05, 0.05, 0], [0.05, 0.05, h * 1.04], 0.045, 0.04, WOOD, 4);
  m.limb([0, 0, 0], [0, 0, h * 0.9], 0.05, 0.02, p.dark, 4);
  for (let i = 0; i < 11; i += 1) {
    const t = i / 11;
    const at: Vec = [0, 0, h * (0.14 + 0.78 * t)];
    m.leaf(at, i * GOLD, { length: 1.02 - 0.5 * t, width: 0.5, rise: 0.42, sag: 0.72, color: i % 2 ? p.green : p.light, widest: 0.62, steps: 4 });
    clump(p, add(at, around(i * GOLD, 0.2, 0.02)), 0.24, h * 0.06, p.green, 0.3, i);
  }
  if (!isIn(season.ripe)) return;
  for (let i = 0; i < 12; i += 1) {
    const t = i / 12;
    fruitAt(p, around(i * 1.7 + 0.5, 0.42 - 0.12 * t, h * (0.16 + 0.6 * t)), 0.15);
  }
}

/** Pumpkin and zucchini: few big leaves on stalks, the fruit on the ground. */
function gourd(p: Plant): void {
  const { m, h, look, season } = p;
  for (let i = 0; i < 10; i += 1) {
    const out = i < 3 ? 0.24 : 0.68;
    const at = around(i * GOLD, out, h * (i < 3 ? 0.92 : 0.66));
    m.limb([0, 0, 0], at, 0.03, 0.02, p.light, 3);
    m.plate(at, i < 3 ? 0.3 : 0.36, i % 2 ? p.green : p.light, { sides: 5, teeth: 0.16, cup: 0.22, facing: around(i * GOLD, 0.5, 1) });
  }
  if (isIn(season.bloom) || isIn(season.ripe)) {
    for (const angle of [0.8, 2.9, 5]) flowerAt({ ...p, look: { ...look, flower: look.flower ?? YELLOW } }, around(angle, 0.42, h * 0.72), 0.19, around(angle, 0.4, 1));
  }
  if (!isIn(season.ripe)) return;
  if (look.fruit?.kind === 'pumpkin') {
    for (const [angle, r] of [[0.2, 0.34], [3.3, 0.27]] as const) {
      const at = around(angle, 0.86, r * 0.72);
      m.ball(at, r, r * 0.74, p.soft(look.fruit.color, 0.05), { fine: true });
      m.limb(add(at, [0, 0, r * 0.6]), add(at, [0.04, 0, r * 1.05]), 0.05, 0.035, p.dark, 4);
    }
  } else {
    const color = p.soft(look.fruit?.color ?? '#3f7a2c', 0.08);
    for (const angle of [0.3, 1.6, 3.4, 4.9]) {
      m.limb(around(angle, 0.42, 0.13), around(angle + 0.25, 1, 0.13), look.fruit ? 0.09 : 0.1, look.fruit ? 0.17 : 0.13, color, 6);
      m.bead(around(angle + 0.25, 1, 0.13), look.fruit ? 0.17 : 0.13, color);
    }
  }
}
const YELLOW: NonNullable<Look['flower']> = { kind: 'star', color: '#f2c935', light: '#f8e48a', eye: '#d99a1c', petals: 5, n: 3 };

// --- grasses, bulbs and tall things -------------------------------------------------------

/** Upright leaves without stems; how a bulb or a clump of grass starts. */
function tuft(p: Plant, n: number, o: { length: number; width: number; rise: number; sag: number; spread?: number }): void {
  for (let i = 0; i < n; i += 1) {
    const length = o.length * (0.78 + 0.3 * p.rand());
    p.m.leaf(around(i * GOLD, (o.spread ?? 0.12) * p.rand(), 0), i * GOLD, {
      length, width: o.width, rise: o.rise - 0.12 * p.rand(), sag: o.sag, color: i % 3 ? p.green : p.light, widest: 0.35, steps: 3,
    });
  }
}

function grass(p: Plant): void {
  const { m, h, look, season, rand } = p;
  if (!look.leaves && !look.flower) {
    // An ornamental grass: a fountain, with light plumes above it.
    for (let i = 0; i < 38; i += 1) {
      const out = 0.35 + 0.65 * rand();
      const color = i % 3 ? p.green : p.light;
      const [foot, bend, tip] = [around(i * GOLD, 0.12, 0), around(i * GOLD, out * 0.6, h * (0.86 - 0.3 * out)), around(i * GOLD, out * 1.08, h * (0.62 - 0.36 * out))];
      const side = around(i * GOLD + Math.PI / 2, 0.06, 0);
      m.tri(add(foot, side), add(foot, side, -1), bend, color);
      m.tri(add(bend, side, 0.8), add(bend, side, -0.8), tip, shade(color, 1.06));
      m.tri(foot, add(bend, side, 0.8), add(bend, side, -0.8), color);
    }
    for (let i = 0; i < 6; i += 1) {
      const at = around(i * GOLD, 0.34, h * 0.8);
      m.limb(around(i * GOLD, 0.08, 0), at, 0.014, 0.01, p.light, 3);
      m.bead(add(at, [0, 0, h * 0.08]), 0.06, p.soft('#d8c79a', 0.1), h * 0.1);
    }
    return;
  }
  if (look.leaves && season.leaves < 0.15) return; // a bulb sleeps in the ground
  const tall = Math.min(h, 4);
  tuft(p, 11, { length: tall * 0.62, width: 0.24, rise: 0.94, sag: 0.24, spread: 0.7 });
  if (!look.flower || !isIn(season.bloom)) return;
  for (let i = 0; i < 7; i += 1) {
    const at = around(i * GOLD, 0.62 * Math.sqrt((i + 0.4) / 7), h * (0.8 + 0.12 * rand()));
    m.limb([at[0] * 0.8, at[1] * 0.8, 0], at, 0.03, 0.025, p.light, 3);
    if (look.form === 'cup') cup(p, at, 0.21);
    else flowerAt(p, at, 0.27, [Math.cos(i * GOLD) * 0.7, Math.sin(i * GOLD) * 0.7, 0.75]);
  }
}

/** A tulip or a crocus: a closed cup with pointed petals. */
function cup(p: Plant, at: Vec, r: number): void {
  const { flower } = p.look;
  if (!flower) return;
  const [color, light] = [petal(flower.color), petal(flower.light)];
  p.m.ball(add(at, [0, 0, r * 0.75]), r, r * 1.05, color);
  for (let i = 0; i < 3; i += 1) {
    const angle = (i / 3) * TURN;
    p.m.tri(add(at, around(angle - 0.8, r * 0.98, r)), add(at, around(angle + 0.8, r * 0.98, r)), add(at, around(angle, r * 0.95, r * 2.25)), light);
  }
}

function cattail(p: Plant): void {
  const { m, h, rand } = p;
  tuft(p, 14, { length: h * 0.86, width: 0.12, rise: 0.97, sag: 0.12, spread: 0.5 });
  for (let i = 0; i < 6; i += 1) {
    const at = around(i * GOLD, 0.45 * Math.sqrt(i / 6), h * (0.74 + 0.1 * rand()));
    m.limb([at[0] * 0.6, at[1] * 0.6, 0], at, 0.022, 0.02, p.light, 3);
    m.limb(at, add(at, [0, 0, h * 0.13]), 0.07, 0.07, p.soft('#7a4a26', 0.1), 6);
    m.limb(add(at, [0, 0, h * 0.13]), add(at, [0, 0, h * 0.18]), 0.018, 0, p.light, 3);
  }
}

function maize(p: Plant): void {
  const { m, h, season } = p;
  m.limb([0, 0, 0], [0, 0, h * 0.86], 0.11, 0.07, p.light, 5);
  for (let i = 0; i < 9; i += 1) {
    const t = i / 9;
    m.leaf([0, 0, h * (0.1 + 0.66 * t)], i * Math.PI + 0.35 * (i % 3), {
      length: 1.55 - 0.5 * t, width: 0.36, rise: 0.78, sag: 0.95, color: i % 2 ? p.green : p.light, widest: 0.3, steps: 5,
    });
  }
  const tassel = p.soft('#e3c463', 0.1);
  for (let i = 0; i < 6; i += 1) {
    m.limb([0, 0, h * 0.84], add([0, 0, h * 0.84], around(i * GOLD, i ? 0.3 : 0, h * (i ? 0.12 : 0.16))), 0.05, 0, tassel, 3);
  }
  if (!isIn(season.ripe)) return;
  for (const [angle, z] of [[0.6, 0.42], [3.6, 0.52]] as const) {
    const at = around(angle, 0.1, h * z);
    m.limb(at, add(at, around(angle, 0.2, h * 0.13)), 0.14, 0.07, p.soft('#f2cf4e', 0.05), 6);
    m.leaf(at, angle, { length: 0.4, width: 0.22, rise: 0.8, sag: 0.1, color: p.light, steps: 2 });
  }
}

function sunflower(p: Plant): void {
  const { m, h, look, season } = p;
  m.limb([0, 0, 0], [0, 0, h * 0.88], 0.09, 0.06, p.light, 5);
  for (let i = 0; i < 7; i += 1) {
    m.leaf([0, 0, h * (0.14 + 0.1 * i)], i * GOLD, { length: 1.05 - 0.06 * i, width: 0.64, rise: 0.5, sag: 0.62, color: i % 2 ? p.green : p.light, widest: 0.4 });
  }
  const face: Vec = [-0.35, -0.75, 0.55];
  const at: Vec = [-0.05, -0.1, h - 0.72];
  const isBlooming = isIn(season.bloom);
  if (isBlooming) {
    m.plate(at, 0.98, p.soft('#f0b429', 0.05), { sides: 13, teeth: 0.4, cup: 0.12, facing: face });
    m.plate(add(at, face, 0.05), 0.78, p.soft('#f7cf52', 0.05), { sides: 11, teeth: 0.35, cup: 0.15, facing: face });
  }
  m.plate(add(at, face, 0.12), isBlooming ? 0.42 : 0.3, isBlooming ? p.soft(look.flower?.eye ?? '#6b4423', 0) : p.dark, { sides: 9, facing: face });
}

// --- vegetables ----------------------------------------------------------------------------

/** The shoulder of a root that looks out of the soil. */
function root(p: Plant, r: number): void {
  if (p.look.bulb) p.m.ball([0, 0, r * 0.35], r, r, p.soft(p.look.bulb, 0.02), { fine: r > 0.25 });
}

function allium(p: Plant): void {
  const { m, h, look, season } = p;
  root(p, look.bulb ? 0.36 : 0);
  const n = look.flower ? 26 : 9;
  for (let i = 0; i < n; i += 1) {
    const lean = 0.18 + 0.62 * Math.sqrt(i / n);
    const foot = around(i * GOLD, look.flower ? 0.25 * Math.sqrt(i / n) : 0.08, look.bulb ? 0.3 : 0);
    const bend = around(i * GOLD, lean * 0.55, h * 0.66);
    m.limb(foot, bend, look.flower ? 0.035 : 0.1, look.flower ? 0.028 : 0.075, i % 2 ? p.green : p.light, 4);
    m.limb(bend, around(i * GOLD, lean, h * (0.98 - 0.25 * lean)), look.flower ? 0.028 : 0.075, 0, i % 2 ? p.light : p.green, 4);
  }
  if (!look.flower || !isIn(season.bloom)) return;
  for (let i = 0; i < 9; i += 1) flowerAt(p, around(i * GOLD, 0.66 * Math.sqrt((i + 0.5) / 9), h * 0.93), 0.16);
}

/** A leek: a white shank, and leaves in one plane like a fan. */
function leek(p: Plant): void {
  const { m, h } = p;
  m.limb([0, 0, 0], [0, 0, h * 0.3], 0.24, 0.25, p.soft('#f4f6e6', 0.1), 7);
  for (let i = 0; i < 8; i += 1) {
    const side = i % 2 ? 0 : Math.PI;
    m.leaf([0, 0, h * (0.22 + 0.025 * i)], side + 0.35, {
      length: h * (0.46 + 0.045 * i), width: 0.46, rise: 0.62 + 0.045 * i, sag: 0.42 - 0.03 * i, color: i % 3 ? p.green : p.light, fold: 0.7, widest: 0.25, steps: 4,
    });
  }
}

/** Carrots, dill, cosmos: fine cut leaves; umbels or daisies above them. */
function feathery(p: Plant): void {
  const { m, h, look, season, rand } = p;
  if (look.bulb) root(p, 0.24);
  const isTall = !look.bulb;
  const n = isTall ? 9 : 10;
  for (let i = 0; i < n; i += 1) {
    const angle = i * GOLD;
    const lean = isTall ? 0.62 * Math.sqrt((i + 0.5) / n) : 0.5 + 0.45 * (i / n);
    const tip = around(angle, lean, h * (isTall ? 0.95 - 0.3 * lean : 0.98 - 0.42 * (i / n)));
    const foot = around(angle, 0.06, look.bulb ? 0.15 : 0);
    m.limb(foot, tip, 0.028, 0.012, p.light, 3);
    // Small leaves in pairs along the stem, shorter towards its tip.
    for (let k = 1; k < 7; k += 1) {
      const at = mixVec(foot, tip, 0.3 + 0.115 * k);
      const length = 0.36 * (1.15 - 0.12 * k);
      for (const side of [-1.25, 1.25]) {
        const end = add(at, around(angle + side, length, length * 0.35));
        const w = around(angle, 0.045, 0.03);
        m.tri(add(at, w), add(at, w, -1), end, k % 2 ? p.green : p.light);
      }
    }
    if (look.flower && isIn(season.bloom)) {
      const isUmbel = look.flower.kind === 'umbel';
      const at = add(tip, [0, 0, h * 0.05]);
      m.limb(tip, at, 0.015, 0.015, p.light, 3);
      flowerAt(p, at, isUmbel ? 0.24 : 0.21, around(angle, 0.3 * rand(), 1));
    }
  }
}

/** Broccoli and cauliflower in their leaves; an artichoke carries its heads on stems. */
function head(p: Plant): void {
  const { m, h, look } = p;
  const color = p.soft(look.head ?? '#4a8a50', 0.12);
  if (look.frilly) {
    for (let i = 0; i < 11; i += 1) {
      m.leaf([0, 0, h * 0.06], i * GOLD, { length: 1.12, width: 0.34, rise: 0.72, sag: 0.72, color: i % 2 ? p.green : p.light, steps: 4 });
    }
    for (const [angle, out, z] of [[0, 0, 0.88], [1.4, 0.36, 0.66], [4, 0.36, 0.6]] as const) {
      const at = around(angle, out, h * z);
      m.limb([0, 0, 0], at, 0.05, 0.04, p.light, 4);
      m.ball(at, 0.2, 0.2, color);
      for (const k of [0, 1]) m.skirt(add(at, [0, 0, 0.27 - 0.1 * k]), 0.23, 0.22, shade(color, 0.92 + 0.14 * k), 5, 0.4, k);
    }
    return;
  }
  for (let i = 0; i < 9; i += 1) {
    m.leaf([0, 0, h * 0.1], i * GOLD, { length: 1.05, width: 0.52, rise: 0.66, sag: 0.38, color: i % 2 ? p.green : p.light, fold: 0.35, widest: 0.62 });
  }
  const top = h * 0.62;
  m.limb([0, 0, 0], [0, 0, top], 0.16, 0.22, p.light, 6);
  m.ball([0, 0, top], 0.4, 0.26, color, { fine: true, lumps: 0.1 });
  for (let i = 0; i < 8; i += 1) m.ball(around(i * GOLD, 0.32 * Math.sqrt((i + 0.4) / 8), top + 0.2 - 0.012 * i), 0.15, 0.12, shade(color, 0.94 + 0.03 * (i % 4)));
}

function rosette(p: Plant): void {
  const { m, h, look, season } = p;
  const rib = look.rib ? p.soft(look.rib, 0.08) : p.light;
  if (look.bulb) root(p, 0.34);
  switch (look.profile) {
    case 'closed_heart': {
      // A cabbage: a tight ball in wide open leaves.
      for (let i = 0; i < 9; i += 1) {
        m.leaf([0, 0, h * 0.05], i * GOLD, { length: 1.02, width: 0.74, rise: 0.46, sag: 0.3, color: i % 2 ? p.green : p.dark, fold: 0.3, widest: 0.6 });
      }
      const r = Math.min(0.52, h * 0.5);
      m.ball([0, 0, h * 0.94 - r * 0.96], r, r * 0.96, mix(p.light, CREAM, 0.25), { fine: true, lumps: 0.03 });
      if (m.isFine) return; // a smooth ball needs no leaves that cut into it
      for (let i = 0; i < 4; i += 1) {
        m.leaf(around(i * 1.6, r * 0.5, h * 0.12), i * 1.6, { length: h * 0.85, width: 0.66, rise: 0.92, sag: 0.2, color: mix(p.green, p.light, 0.5), fold: 0.5, widest: 0.6 });
      }
      return;
    }
    case 'upright_ribbed':
      // Chard and rhubarb: leaves held up on thick coloured stalks.
      for (let i = 0; i < 9; i += 1) {
        const lean = 0.2 + 0.5 * Math.sqrt(i / 9);
        const at = around(i * GOLD, lean * 0.7, h * (0.52 - 0.12 * lean));
        m.limb(around(i * GOLD, 0.08, 0), at, 0.06, 0.045, rib, 4);
        m.leaf(at, i * GOLD, { length: Math.max(h * 0.52, 0.5), width: 0.5, rise: 0.88 - 0.4 * lean, sag: 0.4, color: i % 2 ? p.green : p.light, widest: 0.42, steps: 4 });
      }
      return;
    case 'ruffled':
      // Kale: a stem, crinkled leaves all round it.
      m.limb([0, 0, 0], [0, 0, h * 0.55], 0.09, 0.07, p.light, 5);
      for (let i = 0; i < 13; i += 1) {
        const t = i / 13;
        const from: Vec = [0, 0, h * (0.14 + 0.44 * t)];
        const tip = around(i * GOLD, 0.92 - 0.5 * t, h * (0.42 + 0.5 * t));
        m.limb(from, tip, 0.03, 0.02, p.light, 3);
        if (m.isFine) {
          m.leaf(mixVec(from, tip, 0.35), i * GOLD, { length: 0.72 - 0.2 * t, width: 0.34, rise: 0.55 + 0.3 * t, sag: 0.35, color: i % 2 ? p.green : p.light, widest: 0.55, steps: 2 });
          for (let k = 0; k < 22; k += 1) {
            const side = around(i * GOLD + Math.PI / 2, 0.18 * (k % 2 ? 1 : -1) * (0.6 + 0.5 * p.rand()), 0.05 * p.rand());
            const out: Vec = [side[0] * 4 + p.rand() - 0.5, side[1] * 4 + p.rand() - 0.5, p.rand() - 0.2];
            m.card(add(mixVec(from, tip, 0.5 + 0.55 * p.rand()), side), out, [p.rand() - 0.5, p.rand() - 0.5, 0.8], 0.12, 0.13, k % 3 ? p.green : p.light, 0.85 + 0.35 * p.rand());
          }
          continue;
        }
        for (const [k, r] of [[0.62, 0.19], [0.95, 0.23]] as const) m.ball(mixVec(from, tip, k), r, r * 0.6, i % 2 ? p.green : p.light, { lumps: 0.42, seed: i + k });
      }
      return;
    case 'open_whorl':
      // Lettuce: wide leaves in three rings, lightest in the middle.
      for (let i = 0; i < 17; i += 1) {
        const t = i / 17;
        m.leaf([0, 0, h * 0.04], i * GOLD, {
          length: 1.04 - 0.5 * t, width: 0.62 - 0.12 * t, rise: 0.36 + 0.5 * t, sag: 0.34 - 0.1 * t, color: mix(p.green, mix(p.light, CREAM, 0.2), t), fold: 0.45, widest: 0.7,
        });
      }
      return;
    default: {
      // Radish, spinach, parsley: a bunch of leaves on short stalks.
      const n = look.bulb ? 7 : 14;
      for (let i = 0; i < n; i += 1) {
        const t = i / n;
        const at = around(i * GOLD, 0.3 + 0.2 * (1 - t), h * (0.42 + 0.2 * t));
        m.limb(around(i * GOLD, 0.05, look.bulb ? 0.3 : 0), at, 0.035, 0.025, rib, 3);
        m.leaf(at, i * GOLD, { length: 0.62, width: look.frilly ? 0.46 : 0.36, rise: 0.5 + 0.4 * t, sag: 0.4, color: i % 2 ? p.green : p.light, widest: 0.6 });
      }
      if (look.flower && isIn(season.bloom)) for (let i = 0; i < 5; i += 1) flowerAt(p, around(i * GOLD, 0.4, h), 0.18);
    }
  }
}

function cactus(p: Plant): void {
  const { m, h } = p;
  const column = (at: Vec, r: number, top: number) => {
    for (let i = 0; i < 9; i += 1) {
      const [a, b] = [(i / 9) * TURN, ((i + 1) / 9) * TURN];
      const rib = (angle: number, k: number, z: number) => add([at[0], at[1], 0], around(angle, r * k, z));
      const middle = (a + b) / 2;
      const shoulder = top - r * 0.5;
      for (const [u, v, color] of [[a, middle, p.green], [middle, b, p.light]] as const) {
        const [ku, kv] = u === a ? [1, 0.78] : [0.78, 1];
        m.quad(rib(u, ku, at[2]), rib(v, kv, at[2]), rib(v, kv, shoulder), rib(u, ku, shoulder), color);
        m.tri(rib(u, ku, shoulder), rib(v, kv, shoulder), [at[0], at[1], top], color);
      }
    }
  };
  const r = Math.min(0.5, h * 0.42);
  column([0, 0, 0], r, h);
  for (const [side, z, top] of [[-1, 0.36, 0.72], [1, 0.48, 0.86]] as const) {
    if (h < 1) continue;
    m.limb([side * r * 0.6, 0, h * z], [side * 0.78, 0, h * z], r * 0.4, r * 0.4, p.green, 7);
    column([side * 0.78, 0, h * z - r * 0.3], r * 0.44, h * top);
  }
  m.bead([0, 0, h], 0.13, p.soft('#e77aa0', 0.1));
}

function agave(p: Plant): void {
  for (let i = 0; i < 21; i += 1) {
    const t = i / 21;
    p.m.leaf([0, 0, p.h * 0.04], i * GOLD, { length: 1.02 - 0.42 * t, width: 0.3, rise: 0.25 + 0.68 * t, sag: 0.06, color: mix(p.dark, p.light, 0.35 + 0.6 * t), fold: 0.8, widest: 0.3 });
  }
}

/** Water lilies: round leaves with a notch, flat on the water. */
function pads(p: Plant): void {
  const { m } = p;
  for (let i = 0; i < 8; i += 1) {
    const r = 0.26 + 0.06 * p.rand();
    const at = around(i * GOLD, 0.72 * Math.sqrt((i + 0.3) / 8), 0.03 + 0.008 * i);
    for (let k = 0; k < 9; k += 1) {
      const [a, b] = [i + (k / 10) * TURN, i + ((k + 1) / 10) * TURN];
      m.tri(at, add(at, around(a, r, 0)), add(at, around(b, r, 0)), i % 2 ? p.green : p.light);
    }
  }
  if (isIn(p.season.bloom)) for (const angle of [0.5, 2.7, 4.8]) flowerAt(p, around(angle, 0.45, 0.12), 0.22);
}

/** Out of flower a bulb is lower than the plan says, and water lilies lie flat. */
const MAY_BE_SHORT = new Set(['grass', 'cup', 'pads']);

const FORMS: Record<string, (p: Plant) => void> = {
  canopy, conifer, palm, bamboo, hedge, mound, ground, climber, cane, staked, gourd, grass, cup: grass, cattail,
  maize, flower: sunflower, allium, leek, feathery, head, rosette, cactus, agave, pads,
};
export const FORM_NAMES = Object.keys(FORMS);

/**
 * How slim a form may get, as height by radius. A plan can hold a sunflower three metres
 * high in a circle of ten centimetres; as a bare line nobody would know it.
 */
const SLIMMEST: Record<string, number> = { bamboo: 9, conifer: 9, canopy: 7, maize: 5.5, flower: 5, leek: 5.5, allium: 6.5 };
export const slimmest = (look: Look): number => (look.shape === 'columnar' ? 10 : (SLIMMEST[look.form] ?? 5.5));

/** Leaves of a leafy form on the finer levels, on a plant whose radius is a metre. */
const LEAVES: Record<string, number> = { canopy: 7500, conifer: 7000, hedge: 2600, mound: 3000, ground: 900 };
const HERB_LEAVES = 800;
/** A shrub with fewer leaves than this is so small that nobody sees how it branches. */
const BRANCHED = 1500;
export interface Foliage {
  /** How many leaves, and how long they are; 0 for the plain view. */
  leaves: number;
  leaf: number;
}
export const PLAIN_FOLIAGE: Foliage = { leaves: 0, leaf: 0 };

/** Small leaves on a big plant and few on a small one: a leaf is about as big everywhere. */
export function foliageOf(look: Look, radius: number): Foliage {
  const isHerb = look.form === 'mound' && look.bark === HERB;
  const most = isHerb ? HERB_LEAVES : (LEAVES[look.form] ?? 0);
  const size = Math.min(1.25, Math.max(0.36, (170 / radius) ** (look.form === 'canopy' ? 1 : 0.35)));
  // A small shrub has fewer and bigger ones: there may be a whole row of it.
  const few = look.form === 'mound' && !isHerb ? Math.min(1, radius / 75) : 1;
  const leaf = isHerb ? 0.17 : look.form === 'canopy' ? 0.088 : 0.095;
  return { leaves: Math.round((most / size ** 1.5) * few), leaf: (leaf * size * (look.frilly ? 0.85 : 1)) / Math.sqrt(few) };
}

/** One plant of radius 1 and height `h`; `variant` changes its small irregularities. */
export function buildPlant(look: Look, season: Season, h: number, variant: number, foliage = PLAIN_FOLIAGE): Mesh {
  const isFine = foliage !== PLAIN_FOLIAGE;
  const soft = paler(isFine ? 0.4 : 1);
  const tones = (name: string | undefined) => (palettes[name ?? ''] ?? palettes.fresh ?? ['#4a7a3a', '#6a9a4a', '#a0c878']).map((c) => soft(c));
  const given = look.tint ? new Color(look.tint) : null;
  const summer = given ? [shade(given, 0.7), given, mix(given, WHITE, 0.25)] : tones(look.leaf);
  const autumn = look.autumn ? tones(look.autumn) : summer;
  const tone = (i: number) => mix(summer[i] ?? CREAM, autumn[i] ?? CREAM, season.autumn);
  const plant: Plant = {
    m: new Mesh(isFine), h, look, season, rand: random(variant * 7919 + 17), soft, ...foliage,
    dark: tone(0), green: mix(tone(0), tone(1), 0.65), light: mix(tone(1), tone(2), 0.45), bark: soft(look.bark, 0.25),
  };
  (FORMS[look.form] ?? mound)(plant);
  // A form is drawn freely; the plan has the last word on how high and wide the plant is.
  const { reach, top } = plant.m.size();
  if (!top || !reach) return plant.m;
  const isShort = MAY_BE_SHORT.has(look.form) || season.leaves < 0.6;
  const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value)) / value;
  plant.m.stretch(within(reach, isShort ? 0 : 0.8, 1.2), within(top / h, isShort ? 0 : 0.95, 1.05));
  return plant.m;
}
