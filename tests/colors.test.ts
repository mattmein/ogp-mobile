import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ownFill, ownLine } from '../src/core/colors';
import { drawables } from '../src/core/geometry';
import { parsePlan } from '../src/core/plan';

const PLANS = new URL('./fixtures/plans/', import.meta.url);
const open = (name: string) => drawables(parsePlan(readFileSync(new URL(name, PLANS), 'utf8')));

describe('colours somebody has chosen', () => {
  it('are told from the ones the desktop always writes', () => {
    expect(ownFill({ object_type: 'LAWN', fill_color: '#ff4b6337' })).toEqual({ color: '#4b6337', opacity: 1 });
    expect(ownFill({ object_type: 'HOUSE', fill_color: '#ffB25A3E' })).toBeNull();
    expect(ownFill({ object_type: 'HOUSE', fill_color: '#ffd2b48c' })).toBeNull(); // from before the roof tiles
    expect(ownFill({ object_type: 'LAWN' })).toBeNull();
    expect(ownFill({ object_type: 'LAWN', fill_color: 'green' })).toBeNull();
  });

  it('may be the default one, if chosen, and may be sheer', () => {
    const house = { object_type: 'HOUSE', fill_color: '#ffb25a3e', metadata: { fill_color_explicit: true } };
    expect(ownFill(house)?.color).toBe('#b25a3e');
    expect(ownFill({ object_type: 'LAWN', fill_color: '#804b6337' })?.opacity).toBeCloseTo(0.5, 2);
    expect(ownFill({ object_type: 'LAWN', fill_color: '#004b6337' })).toBeNull();
  });

  it('are known for lines, whose default depends on their style', () => {
    const fence = { type: 'polyline', object_type: 'FENCE', path_fence_style: 'WOODEN_FENCE' };
    expect(ownLine({ ...fence, stroke_color: '#ff2f6f9f' })?.color).toBe('#2f6f9f');
    // The pen of objects that are drawn as pictures.
    expect(ownLine({ type: 'rectangle', object_type: 'GREENHOUSE', stroke_color: '#ff000000' })).toBeNull();
  });

  it('are found in the example plans, and only there', () => {
    const chosen = (name: string) => [...new Set(open(name).flatMap((d) => (d.fill ? [`${d.objectType} ${d.fill.color}`] : [])))].sort();
    expect(chosen('roofs.ogp')).toEqual(['GARAGE_SHED #3d6b8c', 'HOUSE #44546a']);
    expect(chosen('family-garden.ogp')).toEqual([]);
    expect(chosen('modern-garden.ogp')).toContain('RAISED_BED #8b4a2a');
    for (const name of readdirSync(PLANS).filter((n) => n.endsWith('.ogp') && n !== 'edge-cases.ogp')) {
      expect(open(name).filter((d) => d.role === 'plant' && d.fill), name).toEqual([]);
    }
  });
});
