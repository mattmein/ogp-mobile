import { describe, expect, it } from 'vitest';
import {
  between,
  clampView,
  fitTo,
  follow,
  panBy,
  toContent,
  type View,
  wheelStep,
  zoomAt,
} from '../src/ui/gestures';

const limits = { min: 0.1, max: 10 };
const phone = { width: 390, height: 844 };
const plan = { minX: 0, minY: -2000, maxX: 1500, maxY: 0 };
const view: View = { scale: 0.5, x: 30, y: 700 };
const expectPoint = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x);
  expect(a.y).toBeCloseTo(b.y);
};

describe('zoomAt', () => {
  it('keeps what lies under the point', () => {
    const at = { x: 100, y: 200 };
    const zoomed = zoomAt(view, at, 3, limits);
    expect(zoomed.scale).toBeCloseTo(1.5);
    expectPoint(toContent(zoomed, at), toContent(view, at));
  });

  it('stops at the limits without moving the plan', () => {
    const at = { x: 100, y: 200 };
    const most = zoomAt(view, at, 1000, limits);
    expect(most.scale).toBe(10);
    expectPoint(toContent(most, at), toContent(view, at));
    expect(zoomAt(most, { x: 7, y: 7 }, 2, limits)).toEqual(most);
    expect(zoomAt(view, at, 1e-6, limits).scale).toBe(0.1);
  });
});

describe('follow', () => {
  it('pans with one finger', () => {
    const moved = follow(
      view,
      { middle: { x: 10, y: 10 }, spread: 1 },
      { middle: { x: 25, y: 4 }, spread: 1 },
      limits,
    );
    expect(moved).toEqual(panBy(view, 15, -6));
  });

  it('keeps the plan under two fingers that spread and travel', () => {
    const from = { middle: { x: 100, y: 300 }, spread: 80 };
    const to = { middle: { x: 140, y: 280 }, spread: 200 };
    const moved = follow(view, from, to, limits);
    expect(moved.scale).toBeCloseTo(1.25);
    expectPoint(toContent(moved, to.middle), toContent(view, from.middle));
  });
});

describe('fitTo and clampView', () => {
  it('fits the longer side and centres', () => {
    const fitted = fitTo(plan, phone, 20, 4);
    expect(fitted.scale).toBeCloseTo(350 / 1500);
    expectPoint(toContent(fitted, { x: 195, y: 422 }), { x: 750, y: -1000 });
    expect(clampView(fitted, plan, phone)).toEqual(fitted);
  });

  it('does not blow up a tiny pot, and survives an empty box and a hidden element', () => {
    const pot = { minX: 10, minY: 10, maxX: 30, maxY: 30 };
    expect(fitTo(pot, phone, 20, 4).scale).toBe(4);
    const nothing = { minX: 5, minY: 5, maxX: 5, maxY: 5 };
    for (const size of [phone, { width: 0, height: 0 }]) {
      const { scale, x, y } = fitTo(nothing, size, 20, 4);
      expect(scale).toBeGreaterThan(0);
      expect(Number.isFinite(x + y)).toBe(true);
    }
  });

  it('never lets the plan out of sight', () => {
    for (const [dx, dy] of [[1e6, 0], [-1e6, 0], [0, 1e6], [-1e6, -1e6]] as const) {
      for (const scale of [0.1, 0.3, 5]) {
        const { x, y } = toContent(
          clampView({ scale, x: dx, y: dy }, plan, phone),
          { x: 195, y: 422 },
        );
        expect(x).toBeGreaterThanOrEqual(-1e-6);
        expect(x).toBeLessThanOrEqual(1500 + 1e-6);
        expect(y).toBeGreaterThanOrEqual(-2000 - 1e-6);
        expect(y).toBeLessThanOrEqual(1e-6);
      }
    }
  });
});

describe('between', () => {
  it('starts and ends exactly, and passes through the middle steadily', () => {
    const target = fitTo({ minX: 300, minY: -500, maxX: 500, maxY: -400 }, phone, 20, 4);
    expect(between(view, target, 1, phone)).toBe(target);
    const begin = between(view, target, 0, phone);
    expect(begin.scale).toBeCloseTo(view.scale);
    expectPoint(begin, view);
    let last = view.scale;
    for (const t of [0.2, 0.4, 0.6, 0.8]) {
      const { scale } = between(view, target, t, phone);
      expect(scale).toBeGreaterThan(last);
      last = scale;
    }
    // Without a zoom it is a plain, even glide.
    expectPoint(between(view, panBy(view, 100, 40), 0.25, phone), { x: 55, y: 710 });
  });
});

describe('wheelStep', () => {
  const wheel = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false };
  it('tells a mouse wheel, two fingers and a trackpad pinch apart', () => {
    expect(wheelStep({ ...wheel, deltaY: 120 })).toEqual({ zoom: 1 / 1.2 });
    expect(wheelStep({ ...wheel, deltaY: -3, deltaMode: 1 })).toEqual({ zoom: 1.2 });
    expect(wheelStep({ ...wheel, deltaX: 4, deltaY: -7.5 })).toEqual({ dx: -4, dy: 7.5 });
    const pinch = wheelStep({ ...wheel, deltaY: -2, ctrlKey: true });
    expect('zoom' in pinch && pinch.zoom).toBeGreaterThan(1);
  });
});
