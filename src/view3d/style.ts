/**
 * How the 3D view looks on each level of detail. The lowest is a plain pastel model any device can
 * draw; from the next one on there are round shapes, single leaves, patterns and a low sun.
 */
import { Color, DoubleSide, type Material, MeshDepthMaterial, MeshLambertMaterial } from 'three';
import { withSurfaces } from './surfaces';

const PASTEL = {
  compost: '#4d3d31', ground: '#dfe8cd', lawn: '#cbdcae', bed: '#a98a6c', soil: '#97795d', rim: '#cdb08a', paved: '#ddd6c8', water: '#a6cedb',
  house: '#efe3d0', roof: '#cb9179', glass: '#d3e8ea', wood: '#cdb08a', hedge: '#94b684', furniture: '#d8ccb8', line: '#c9b69a',
  stone: '#cfc8ba', metal: '#a9b0ac', timber: '#a98d6e',
};
const NATURAL: typeof PASTEL = {
  compost: '#2b211b', ground: '#a3b272', lawn: '#97b062', bed: '#8f7056', soil: '#7d604a', rim: '#bf9d74', paved: '#d3cab9', water: '#8dbccb',
  house: '#ecdfca', roof: '#c4806a', glass: '#cfe3e4', wood: '#c4a27a', hedge: '#7d9f63', furniture: '#cebd9f', line: '#bda888',
  stone: '#c0b8a8', metal: '#9aa29e', timber: '#947557',
};
/** What only the finer levels draw; the tones are the desktop's, a little lighter. */
const DETAILS = {
  frame: '#f1efe9', iron: '#565c62', pane: '#4c6b80', door: '#7d5a41', gate: '#c3c8cb', brass: '#cca84e', shingle: '#8d7466',
  gravel: '#cdc5b4', pebble: '#b9b5aa', sand: '#e0cfa6', concrete: '#c4c3bd', slate: '#8b9198', terracotta: '#cd8a68', brick: '#b5725a',
  mulch: '#7a5a43', dirt: '#a98c6c', corten: '#a0603f',
};
export type Palette = Record<keyof typeof PASTEL | keyof typeof DETAILS, Color>;

export interface Style {
  isFine: boolean;
  /** Leaves and tufts of grass in the whole garden: with more plants, each gets fewer and bigger leaves. */
  leaves: number;
  tufts: number;
  /** Where there is room, a plant gets up to so many times its usual leaves, and smaller ones. */
  lush: number;
  /** Pixels drawn for each pixel of the page, at most; and while the view turns on a device that takes a while. */
  sharpness: number;
  glide: number;
  /** Width of the picture the shadows are taken from. */
  shadows: number;
  colors: Palette;
  /** For ground and buildings: a wall seen edge-on would otherwise glint through the roof above it. */
  solid: Material;
  plant: Material;
  /** The same, washed out: plants with nothing to do while others have. */
  pale: Material;
  /** Clear enough to see what grows behind two panes and a roof. */
  glass: Material;
  /** Steep walls would shade themselves in stripes without the offset. */
  shadow: Material;
}

const paletteOf = (hexes: typeof PASTEL) =>
  Object.fromEntries(Object.entries({ ...hexes, ...DETAILS }).map(([name, hex]) => [name, new Color(hex)])) as Palette;
/** One light material for everything; the colours are in the corners. */
const base = { vertexColors: true, flatShading: true, side: DoubleSide } as const;
const solid = { ...base, polygonOffset: true, polygonOffsetFactor: 1 };
const shared = {
  solid: new MeshLambertMaterial(solid),
  pale: new MeshLambertMaterial({ ...base, color: 0xdadada, emissive: 0xdfe8cd, emissiveIntensity: 0.2 }),
  glass: new MeshLambertMaterial({ ...base, transparent: true, opacity: 0.2, depthWrite: false }),
  shadow: new MeshDepthMaterial({ polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 6 }),
};

const leafy = new MeshLambertMaterial({ ...base, flatShading: false });
leafy.onBeforeCompile = (shader) => {
  // three.js turns the normal of a face seen from behind. A leaf keeps the one of its crown,
  // or half of them would be dark specks.
  const chunk = '#include <normal_fragment_begin>';
  shader.fragmentShader = shader.fragmentShader.replace(chunk, `${chunk}\nnormal = normalize( vNormal );`);
};

const PLAIN: Style = {
  ...shared, isFine: false, leaves: 0, tufts: 0, lush: 1, sharpness: 2, glide: 1, shadows: 2048, colors: paletteOf(PASTEL), plant: new MeshLambertMaterial(base),
};
const FINE: Style = { ...PLAIN, isFine: true, colors: paletteOf(NATURAL), plant: leafy, solid: withSurfaces(new MeshLambertMaterial(solid)) };
/** From what any device can draw to what only a strong one can. `tuner.ts` picks one of them. */
export const LEVELS = [
  PLAIN,
  { ...FINE, leaves: 60_000, tufts: 4_000 },
  { ...FINE, leaves: 130_000, tufts: 12_000, glide: 1.25 },
  { ...FINE, leaves: 260_000, tufts: 24_000, glide: 1.5 },
  { ...FINE, leaves: 520_000, tufts: 60_000, lush: 2, sharpness: 2.5, glide: 2, shadows: 4096 },
] as const satisfies readonly Style[];
