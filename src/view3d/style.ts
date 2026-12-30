/**
 * The two looks of the 3D view. The plain one is a pastel model that shows what is to be done;
 * the cinema one is there to be looked at: deeper colours, round shapes and a low sun.
 */
import { Color, DoubleSide, type Material, MeshDepthMaterial, MeshLambertMaterial } from 'three';

const PASTEL = {
  ground: '#dfe8cd', lawn: '#cbdcae', bed: '#a98a6c', soil: '#97795d', rim: '#cdb08a', paved: '#ddd6c8', water: '#a6cedb',
  house: '#efe3d0', roof: '#cb9179', glass: '#d3e8ea', wood: '#cdb08a', hedge: '#94b684', furniture: '#d8ccb8', line: '#c9b69a',
  stone: '#cfc8ba', metal: '#a9b0ac', timber: '#a98d6e',
};
const NATURAL: typeof PASTEL = {
  ground: '#a3b272', lawn: '#97b062', bed: '#8f7056', soil: '#7d604a', rim: '#bf9d74', paved: '#d3cab9', water: '#8dbccb',
  house: '#ecdfca', roof: '#c4806a', glass: '#cfe3e4', wood: '#c4a27a', hedge: '#7d9f63', furniture: '#cebd9f', line: '#bda888',
  stone: '#c0b8a8', metal: '#9aa29e', timber: '#947557',
};
export type Palette = Record<keyof typeof PASTEL, Color>;

export interface Style {
  isCinema: boolean;
  /** Leaves and tufts of grass in the whole garden: with more plants, each gets fewer and bigger leaves. */
  leaves: number;
  tufts: number;
  /** Pixels drawn for each pixel of the page, at most. */
  sharpness: number;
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
  Object.fromEntries(Object.entries(hexes).map(([name, hex]) => [name, new Color(hex)])) as Palette;
/** One light material for everything; the colours are in the corners. */
const base = { vertexColors: true, flatShading: true, side: DoubleSide } as const;
const shared = {
  solid: new MeshLambertMaterial({ ...base, polygonOffset: true, polygonOffsetFactor: 1 }),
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

export const PLAIN: Style = { ...shared, isCinema: false, leaves: 0, tufts: 0, sharpness: 2, colors: paletteOf(PASTEL), plant: new MeshLambertMaterial(base) };
const full: Style = { ...shared, isCinema: true, leaves: 260_000, tufts: 24_000, sharpness: 2, colors: paletteOf(NATURAL), plant: leafy };
/** The cinema view as it should be, and what is left of it on a device that cannot keep up. */
export const CINEMA: readonly [Style, ...Style[]] = [
  full,
  { ...full, leaves: 130_000, tufts: 12_000, sharpness: 1.5 },
  { ...full, leaves: 60_000, tufts: 4_000, sharpness: 1.25 },
];
