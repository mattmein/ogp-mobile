/** Which colours somebody has given an object. The desktop always stores one, also its default. */
import data from '../data/colors.json';
import type { RawObject } from './types';

const { fill: FILLS, line: LINES, style: STYLES } = data as {
  fill: Record<string, string[]>;
  line: Record<string, string>;
  style: Record<string, string>;
};

export interface Paint {
  /** `#rrggbb` */
  color: string;
  /** 0..1 */
  opacity: number;
}

/** Qt writes `#aarrggbb`. Fully transparent is no colour. */
function read(value: unknown): Paint | null {
  const [, alpha = 'ff', color] = /^#([0-9a-f]{2})?([0-9a-f]{6})$/i.exec(typeof value === 'string' ? value : '') ?? [];
  const opacity = Number.parseInt(alpha, 16) / 255;
  return color && opacity ? { color: `#${color.toLowerCase()}`, opacity } : null;
}

/** The colour of a surface, or null while it has the desktop's default. */
export function ownFill(raw: RawObject): Paint | null {
  const paint = read(raw.fill_color);
  if (!paint) return null;
  // The desktop's note that the colour was chosen, be it the default one.
  const isChosen = raw.metadata?.fill_color_explicit === true;
  return isChosen || !FILLS[raw.object_type ?? '']?.includes(paint.color) ? paint : null;
}

/** The colour of a line or an edge, or null while it has the desktop's default. */
export function ownLine(raw: RawObject): Paint | null {
  const paint = read(raw.stroke_color);
  if (!paint) return null;
  const type = raw.object_type ?? '';
  // Objects drawn as pictures, and free curves, are saved with Qt's black pen nobody has chosen.
  if (paint.color === '#000000' && (raw.type !== 'polyline' || !type)) return null;
  const style = typeof raw.path_fence_style === 'string' ? raw.path_fence_style : '';
  return paint.color === LINES[type] || paint.color === STYLES[style] ? null : paint;
}
