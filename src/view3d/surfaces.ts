/**
 * What a surface is made of, on all levels but the lowest. The patterns are worked out by the graphics card
 * from a place on the surface in centimetres, so there are no pictures to load, a plank is as
 * wide on a small terrace as on a large one, and the colour stays the one of the object.
 */
import type { MeshLambertMaterial } from 'three';
import type { RawObject } from '../core/types';
import type { Palette } from './style';

const KINDS = [
  'bare', 'plaster', 'tiles', 'shingles', 'boards', 'paving', 'slate', 'terracotta', 'brick', 'flagstone', 'gravel', 'pebbles', 'masonry', 'earth',
  'mulch', 'glass', 'timber', 'compost',
] as const;
export type SurfaceKind = (typeof KINDS)[number];

export interface Surface {
  kind: SurfaceKind;
  /** Which way rows run on level ground, in radians; on walls and roofs they run level. */
  turn?: number;
  /** Rows run up instead, or across. */
  isUpright?: boolean;
  /** Where the first row begins. */
  from?: readonly [number, number, number];
}
export const numberOf = (surface: Surface): number => KINDS.indexOf(surface.kind);
export const BARE: Surface = { kind: 'bare' };
export const GLASS: Surface = { kind: 'glass' };

type Look = readonly [SurfaceKind, keyof Palette];
/** The desktop's fill patterns (`core/fill_patterns.py`) and the colour each has if nobody chose one. */
const PATTERNS: Record<string, Look> = {
  GRAVEL: ['gravel', 'gravel'], PEBBLES: ['pebbles', 'pebble'], SAND: ['earth', 'sand'], CONCRETE: ['plaster', 'concrete'],
  STONE: ['paving', 'paved'], FLAGSTONE: ['flagstone', 'paved'], SLATE: ['slate', 'slate'], TERRACOTTA: ['terracotta', 'terracotta'],
  BRICK: ['brick', 'brick'], WOOD: ['boards', 'wood'], DECKING: ['boards', 'wood'], SOIL: ['earth', 'bed'], COMPOST: ['earth', 'soil'],
  MULCH: ['mulch', 'mulch'], BARK: ['mulch', 'mulch'], CLAY: ['plaster', 'terracotta'], CORTEN: ['plaster', 'corten'],
};
const PATHS: Record<string, Look> = {
  GRAVEL_PATH: ['gravel', 'gravel'], DIRT_PATH: ['earth', 'dirt'], PAVED_PATH: ['paving', 'paved'], WOODEN_BOARDWALK: ['boards', 'wood'],
  STEPPING_STONES: ['plaster', 'stone'],
};
const read = (table: Record<string, Look>, key: unknown): Look | undefined => (typeof key === 'string' ? table[key] : undefined);
export const patternOf = (raw: RawObject): Look | undefined => read(PATTERNS, raw.fill_pattern) ?? read(PATHS, raw.path_fence_style);

/**
 * `finish` gives how light a point is (x) and how far the surface leans there along and across
 * its rows (yz). `px` is how many centimetres one pixel covers: a pattern too fine to be seen
 * fades out instead of flickering.
 */
const PATTERN_CODE = /* glsl */ `
varying vec3 vSurface;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float seen(float size, float px) { return 1.0 - smoothstep(0.25, 0.8, px / size); }
/** Dark where \`edge\`, the way to the nearest joint, is short. */
float joint(float edge, float width, float px) {
  float blur = max(0.3, px * 0.7);
  return (1.0 - smoothstep(width * 0.5 - blur, width * 0.5 + blur, edge)) * min(1.0, width / px);
}
vec3 slabs(vec2 p, vec2 size, float shift, float gap, float vary, float dark, float px) {
  float row = floor(p.y / size.y);
  p.x += row * shift * size.x;
  vec2 to = (0.5 - abs(fract(p / size) - 0.5)) * size;
  float tone = 1.0 + vary * (hash(vec2(floor(p.x / size.x), row)) - 0.5) * seen(size.y, px);
  return vec3(tone * (1.0 - dark * joint(min(to.x, to.y), gap, px)), 0, 0);
}
vec3 pebbles(vec2 p, float size, float gap, float vary, float dark, float round, float px) {
  p /= size;
  float near = 9.0, next = 9.0;
  vec2 own = vec2(0), way = vec2(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = floor(p) + vec2(x, y);
    vec2 to = cell + 0.15 + 0.7 * vec2(hash(cell), hash(cell + 71.7)) - p;
    float away = length(to);
    if (away < near) { next = near; near = away; own = cell; way = to; }
    else next = min(next, away);
  }
  float clear = seen(size, px);
  float tone = 1.0 + clear * vary * (hash(own + 13.1) - 0.5);
  tone *= 1.0 - dark * joint((next - near) * 0.5 * size, gap, px) * clear;
  return vec3(tone, -way * round * clear);
}
vec3 finish(int kind, vec2 p, float px) {
  float soft = noise(p / 60.0) - 0.5;
  if (kind == 1) return vec3(1.0 + 0.05 * soft + 0.06 * (noise(p / 3.0) - 0.5) * seen(3.0, px), 0, 0);
  if (kind == 2) { // pantiles: a wave along each row, each row lying on the one below
    vec2 size = vec2(24, 33);
    float row = floor(p.y / size.y), up = fract(p.y / size.y), clear = seen(size.x, px);
    float side = fract(p.x / size.x);
    float tone = 1.0 + clear * 0.16 * (hash(vec2(floor(p.x / size.x), row)) - 0.5) + 0.1 * soft;
    tone *= 1.0 - 0.42 * smoothstep(0.84, 0.99, up) * seen(size.y * 0.5, px);
    tone *= 1.0 - 0.3 * joint(min(side, 1.0 - side) * size.x, 2.5, px) * clear;
    return vec3(tone * mix(1.0, 1.09, clear), -0.5 * cos(side * 6.2832) * clear, -0.1 * clear);
  }
  if (kind == 3) return slabs(p, vec2(24, 16), 0.5, 1.2, 0.2, 0.42, px) * vec3(1.0 + 0.1 * soft, 1, 1);
  if (kind == 4) {
    float row = floor(p.y / 14.0);
    float grain = noise(vec2(p.x / 45.0 + row * 7.3, p.y / 1.6)) - 0.5;
    vec3 plank = slabs(p + vec2(hash(vec2(row, 3.0)) * 300.0, 0), vec2(300, 14), 0.0, 1.0, 0.2, 0.55, px);
    return plank * vec3(1.0 + 0.16 * grain * seen(1.6, px), 1, 1);
  }
  if (kind == 5) return slabs(p, vec2(40, 40), 0.5, 1.4, 0.12, 0.36, px) * vec3(1.0 + 0.1 * soft, 1, 1);
  if (kind == 6) return slabs(p, vec2(60, 40), 0.33, 1.0, 0.22, 0.4, px) * vec3(1.0 + 0.16 * soft, 1, 1);
  if (kind == 7) return slabs(p, vec2(30, 30), 0.0, 1.6, 0.16, -0.22, px) * vec3(1.0 + 0.12 * soft, 1, 1);
  if (kind == 8) return slabs(p, vec2(25, 7.5), 0.5, 1.1, 0.26, -0.3, px) * vec3(1.0 + 0.08 * soft, 1, 1);
  if (kind == 9) return pebbles(p, 52.0, 3.0, 0.2, 0.4, 0.0, px) * vec3(1.0 + 0.1 * soft, 1, 1);
  if (kind == 10) return pebbles(p, 4.5, 0.7, 0.42, 0.35, 0.9, px) * vec3(1.0 + 0.12 * soft, 1, 1);
  if (kind == 11) return pebbles(p, 10.0, 1.2, 0.4, 0.45, 0.9, px) * vec3(1.0 + 0.1 * soft, 1, 1);
  if (kind == 12) { // courses of stones of all lengths
    float row = floor(p.y / 17.0);
    vec2 at = vec2(p.x + 14.0 * noise(vec2(p.x / 38.0, row * 5.7)) + 40.0 * hash(vec2(row, 9.0)), p.y);
    return slabs(at, vec2(34, 17), 0.0, 1.8, 0.3, 0.45, px) * vec3(1.0 + 0.14 * (noise(p / 6.0) - 0.5) * seen(6.0, px), 1, 1);
  }
  if (kind == 13) return vec3(1.0 + 0.16 * soft + 0.24 * (noise(p / 3.5) - 0.5) * seen(3.5, px), 0, 0);
  if (kind == 14) { // chips lying every way
    vec2 turned = vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6);
    float chips = max(noise(p / vec2(6, 1.8)), noise(turned / vec2(1.8, 6)));
    return vec3(1.0 + 0.7 * (chips - 0.6) * seen(3.0, px) + 0.12 * soft, 0, 0);
  }
  if (kind == 16) { // one board, grey where the rain has run, with a knot here and there
    float grain = noise(vec2(p.x / 38.0, p.y / 0.9)) - 0.5, crack = noise(vec2(p.x / 22.0, p.y / 0.5));
    vec2 cell = vec2(45, 11), to = fract(p / cell) - 0.25 - 0.5 * vec2(hash(floor(p / cell)), hash(floor(p / cell) + 5.3));
    float knot = 1.0 - smoothstep(0.7, 1.9, length(to * cell * vec2(0.6, 1)));
    float tone = 1.0 + 0.34 * grain * seen(0.9, px) - 0.4 * smoothstep(0.8, 0.95, crack) * seen(0.6, px);
    return vec3(tone * (1.0 - 0.45 * knot * step(0.45, hash(floor(p / cell) + 9.1)) * seen(2.0, px)) * (1.0 + 0.16 * soft), 0, 0);
  }
  if (kind == 17) { // crumbs, and some of what they were made of
    float crumbs = noise(p / 1.7) * 0.6 + noise(p / 4.3) * 0.4;
    float straw = smoothstep(0.8, 0.9, noise(vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6) / vec2(5.0, 0.7)));
    return vec3(1.0 + 1.1 * (crumbs - 0.5) * seen(1.7, px) + 1.3 * straw * seen(1.0, px), 0, 0);
  }
  return vec3(1, 0, 0);
}
`;

/** Teaches a material the patterns; its meshes tell where on which surface a corner lies. */
export function withSurfaces(material: MeshLambertMaterial): MeshLambertMaterial {
  material.onBeforeCompile = (shader) => {
    const after = (chunk: string, code: string) => [`#include <${chunk}>`, `#include <${chunk}>\n${code}`] as const;
    shader.vertexShader = `attribute vec3 surface;\nvarying vec3 vSurface;\n${shader.vertexShader}`.replace(...after('begin_vertex', 'vSurface = surface;'));
    shader.fragmentShader = shader.fragmentShader
      .replace(...after('common', PATTERN_CODE))
      .replace(...after('color_fragment', `
        int kind = int(vSurface.z + 0.5);
        vec2 stX = dFdx(vSurface.xy), stY = dFdy(vSurface.xy);
        vec3 pattern = finish(kind, vSurface.xy, max(0.001, sqrt(max(dot(stX, stX), dot(stY, stY)))));
        diffuseColor.rgb *= pattern.x;`))
      .replace(...after('normal_fragment_begin', `
        if (pattern.y != 0.0 || pattern.z != 0.0) {
          vec3 eyeX = dFdx(-vViewPosition), eyeY = dFdy(-vViewPosition);
          vec3 a = cross(eyeY, normal), b = cross(normal, eyeX);
          vec3 along = a * stX.x + b * stY.x, across = a * stX.y + b * stY.y;
          float size = max(dot(along, along), dot(across, across));
          if (size > 0.0) normal = normalize(normal + (along * pattern.y + across * pattern.z) * faceDirection / sqrt(size));
        }`))
      .replace('#include <opaque_fragment>', `
        if (kind == 15) { // a pane shows the sky above and the garden below
          vec3 look = normalize(vViewPosition);
          vec3 back = inverseTransformDirection(reflect(-look, normal), viewMatrix);
          vec3 sky = mix(vec3(0.62, 0.72, 0.8), vec3(0.3, 0.47, 0.68), smoothstep(0.0, 0.8, back.z));
          vec3 seen = mix(vec3(0.2, 0.26, 0.25), sky, smoothstep(-0.75, 0.05, back.z));
          outgoingLight = mix(outgoingLight, seen, 0.3 + 0.6 * pow(1.0 - abs(dot(look, normal)), 3.0));
        }
        #include <opaque_fragment>`);
  };
  return material;
}
