/**
 * Pan, pinch, wheel and keys for the plan. The mathematics is pure; `bindGestures` turns
 * input into one new view per animation frame. "Content" is the plan as it is drawn:
 * centimetres with Y pointing DOWN, so screen = content * scale + offset on both axes.
 */
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Bounds, Point } from '../core/geometry';

export interface View {
  /** Pixels per centimetre. */
  scale: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Limits {
  min: number;
  max: number;
}
/** Where the fingers are: their middle, and how far they are apart (1 for one finger). */
export interface Grip {
  middle: Point;
  spread: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const toContent = (view: View, at: Point): Point => ({
  x: (at.x - view.x) / view.scale,
  y: (at.y - view.y) / view.scale,
});

/** Zooms about a point of the screen: what lies under it stays under it. */
export function zoomAt(view: View, at: Point, factor: number, limits: Limits): View {
  const scale = clamp(view.scale * factor, limits.min, limits.max);
  const k = scale / view.scale;
  return { scale, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
}

export const panBy = (view: View, dx: number, dy: number): View => ({
  scale: view.scale,
  x: view.x + dx,
  y: view.y + dy,
});

/** The view after the fingers went from one grip to the other. */
export function follow(view: View, from: Grip, to: Grip, limits: Limits): View {
  const zoomed = zoomAt(view, from.middle, to.spread / from.spread, limits);
  return panBy(zoomed, to.middle.x - from.middle.x, to.middle.y - from.middle.y);
}

/** Keeps the middle of the screen on the content, so the plan can never get lost. */
export function clampView(view: View, content: Bounds, viewport: Size): View {
  const { scale } = view;
  const [cx, cy] = [viewport.width / 2, viewport.height / 2];
  return {
    scale,
    x: clamp(view.x, cx - content.maxX * scale, cx - content.minX * scale),
    y: clamp(view.y, cy - content.maxY * scale, cy - content.minY * scale),
  };
}

/** Shows `bounds` whole and centred, at most at `maxScale`. */
export function fitTo(bounds: Bounds, viewport: Size, padding: number, maxScale: number): View {
  const room = (length: number) => Math.max(length - 2 * padding, 1);
  const scale = Math.min(
    room(viewport.width) / Math.max(bounds.maxX - bounds.minX, 1),
    room(viewport.height) / Math.max(bounds.maxY - bounds.minY, 1),
    maxScale,
  );
  return {
    scale,
    x: viewport.width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    y: viewport.height / 2 - ((bounds.minY + bounds.maxY) / 2) * scale,
  };
}

/** A view on the way from `a` to `b`: even zoom, and the middle of the screen glides. */
export function between(a: View, b: View, t: number, viewport: Size): View {
  if (t >= 1) return b;
  const middle = { x: viewport.width / 2, y: viewport.height / 2 };
  const [from, to] = [toContent(a, middle), toContent(b, middle)];
  const scale = a.scale * (b.scale / a.scale) ** t;
  // Glide on the screen, not on the plan, or a zoom would rush at its near end.
  const s =
    Math.abs(b.scale / a.scale - 1) < 1e-3
      ? t
      : (1 / a.scale - 1 / scale) / (1 / a.scale - 1 / b.scale);
  return {
    scale,
    x: middle.x - (from.x + (to.x - from.x) * s) * scale,
    y: middle.y - (from.y + (to.y - from.y) * s) * scale,
  };
}

/** What one wheel event means: a factor to zoom by, or a way to pan. */
export function wheelStep(event: {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}): { zoom: number } | { dx: number; dy: number } {
  // Browsers report a trackpad pinch as a wheel with Ctrl.
  if (event.ctrlKey) return { zoom: Math.exp(-clamp(event.deltaY, -50, 50) / 100) };
  // A mouse wheel moves in big whole steps on one axis, two fingers in small ones.
  const isMouse =
    event.deltaMode !== 0 ||
    (event.deltaX === 0 && Math.abs(event.deltaY) >= 50 && Number.isInteger(event.deltaY));
  if (isMouse) return { zoom: event.deltaY < 0 ? 1.2 : 1 / 1.2 };
  return { dx: -event.deltaX, dy: -event.deltaY };
}

export interface Gestures {
  /** The size of the element and what may be shown in it. */
  setFrame(viewport: Size, content: Bounds, limits: Limits): void;
  show(view: View, animated: boolean): void;
  zoomBy(factor: number): void;
  view(): View;
}

export interface Handlers {
  /** At most once per frame; change one transform and nothing else. */
  draw(view: View): void;
  /** The view has come to rest, or its scale has changed a lot since the last call. */
  rest(view: View): void;
  /** A short touch without movement; `at` in pixels of the element. */
  tap(at: Point, isMouse: boolean): void;
  /** The user has moved the view by hand. */
  moved(): void;
  /** Key 0. */
  home(): void;
}

const TAP_SLOP = 8; // px
const TAP_TIME = 500; // ms
const DOUBLE_TAP = { time: 300, slop: 30, zoom: 2 };
const KEY_ZOOM: Record<string, number> = { '+': 1.4, '=': 1.4, '-': 1 / 1.4, _: 1 / 1.4 };
const KEY_PAN: Record<string, [number, number]> = {
  ArrowLeft: [60, 0],
  ArrowRight: [-60, 0],
  ArrowUp: [0, 60],
  ArrowDown: [0, -60],
};

export function bindGestures(
  element: Element & GlobalEventHandlers,
  handlers: Handlers,
): Gestures & { dispose(): void } {
  let view: View = { scale: 1, x: 0, y: 0 };
  let viewport: Size = { width: 0, height: 0 };
  let content: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let limits: Limits = { min: 1e-3, max: 1e3 };

  let frame = 0;
  let animation = 0;
  let resting = 0;
  let restScale = 1;

  const pointers = new Map<number, Point>();
  let start: { view: View; grip: Grip } | null = null;
  let press: { at: Point; time: number } | null = null;
  let lastTap: { at: Point; time: number } | null = null;

  const rest = () => {
    window.clearTimeout(resting);
    restScale = view.scale;
    handlers.rest(view);
  };
  const draw = () => {
    frame = 0;
    handlers.draw(view);
    const ratio = view.scale / restScale;
    if (ratio > 1.7 || ratio < 1 / 1.7) rest();
  };
  const set = (next: View) => {
    view = next;
    frame ||= requestAnimationFrame(draw);
  };
  const stop = () => {
    cancelAnimationFrame(animation);
    animation = 0;
  };
  const show = (target: View, animated: boolean) => {
    stop();
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animated || calm || document.hidden) {
      view = target;
      handlers.draw(view); // now, not next frame: the first picture must be right
      rest();
      return;
    }
    const from = view;
    let begun = 0;
    const step = (now: number) => {
      begun ||= now;
      const t = Math.min(1, (now - begun) / 260);
      view = between(from, target, 1 - (1 - t) ** 3, viewport);
      handlers.draw(view);
      if (t < 1) animation = requestAnimationFrame(step);
      else rest();
    };
    animation = requestAnimationFrame(step);
  };
  const byHand = (next: View, animated = false) => {
    handlers.moved();
    const target = clampView(next, content, viewport);
    if (animated) show(target, true);
    else set(target);
  };
  const restSoon = () => {
    window.clearTimeout(resting);
    resting = window.setTimeout(rest, 160);
  };
  const zoomBy = (factor: number) => {
    const middle = { x: viewport.width / 2, y: viewport.height / 2 };
    byHand(zoomAt(view, middle, factor, limits), true);
  };

  const local = (event: MouseEvent): Point => {
    const box = element.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const grip = (): Grip => {
    const [a, b] = [...pointers.values()];
    if (!a) return { middle: { x: 0, y: 0 }, spread: 1 };
    if (!b) return { middle: a, spread: 1 };
    return {
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      spread: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1),
    };
  };
  /** Every finger that comes or goes starts a new stretch, so nothing jumps. */
  const regrip = () => {
    start = pointers.size ? { view, grip: grip() } : null;
  };

  const tapped = (at: Point, time: number, isMouse: boolean) => {
    const isSecond =
      lastTap &&
      time - lastTap.time < DOUBLE_TAP.time &&
      Math.hypot(at.x - lastTap.at.x, at.y - lastTap.at.y) < DOUBLE_TAP.slop;
    if (isSecond) byHand(zoomAt(view, at, DOUBLE_TAP.zoom, limits), true);
    else handlers.tap(at, isMouse);
    lastTap = isSecond ? null : { at, time };
  };

  const listeners: { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void } = {
    pointerdown(event) {
      if (event.button !== 0 || pointers.size === 2) return;
      stop();
      window.clearTimeout(resting);
      element.setPointerCapture(event.pointerId);
      const at = local(event);
      pointers.set(event.pointerId, at);
      press = pointers.size === 1 ? { at, time: event.timeStamp } : null;
      regrip();
    },
    pointermove(event) {
      if (!pointers.has(event.pointerId)) return;
      const at = local(event);
      pointers.set(event.pointerId, at);
      if (press && Math.hypot(at.x - press.at.x, at.y - press.at.y) < TAP_SLOP) return;
      press = null;
      if (start) byHand(follow(start.view, start.grip, grip(), limits));
    },
    pointerup(event) {
      if (!pointers.delete(event.pointerId)) return;
      regrip();
      if (pointers.size) return;
      rest();
      if (press && event.timeStamp - press.time < TAP_TIME) {
        tapped(press.at, event.timeStamp, event.pointerType === 'mouse');
      }
      press = null;
    },
    pointercancel(event) {
      if (!pointers.delete(event.pointerId)) return;
      press = null;
      regrip();
      if (!pointers.size) rest();
    },
    // `touch-action: none` is not enough: Chromium still sees a fling after a quick pan
    // and swallows the next tap on a button as the one that stops it.
    touchmove: (event) => event.preventDefault(),
    wheel(event) {
      event.preventDefault();
      stop();
      const step = wheelStep(event);
      byHand(
        'zoom' in step
          ? zoomAt(view, local(event), step.zoom, limits)
          : panBy(view, step.dx, step.dy),
      );
      restSoon();
    },
    keydown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const zoom = KEY_ZOOM[event.key];
      const pan = KEY_PAN[event.key];
      if (zoom) zoomBy(zoom);
      else if (pan) byHand(panBy(view, ...pan));
      else if (event.key === '0') handlers.home();
      else return;
      event.preventDefault();
    },
  };
  const all = Object.entries(listeners) as [string, EventListener][];
  for (const [name, listener] of all) element.addEventListener(name, listener, { passive: false });

  return {
    setFrame(size, bounds, scales) {
      viewport = size;
      content = bounds;
      limits = scales;
    },
    show,
    zoomBy,
    view: () => view,
    dispose() {
      stop();
      cancelAnimationFrame(frame);
      window.clearTimeout(resting);
      for (const [name, listener] of all) element.removeEventListener(name, listener);
    },
  };
}

/** Binds the gestures while the element is mounted; the newest handlers are always used. */
export function useGestures(
  element: RefObject<SVGSVGElement | null>,
  handlers: Handlers,
): RefObject<Gestures | null> {
  const latest = useRef(handlers);
  latest.current = handlers;
  const gestures = useRef<Gestures>(null);
  useLayoutEffect(() => {
    if (!element.current) return;
    const bound = bindGestures(element.current, {
      draw: (view) => latest.current.draw(view),
      rest: (view) => latest.current.rest(view),
      tap: (at, isMouse) => latest.current.tap(at, isMouse),
      moved: () => latest.current.moved(),
      home: () => latest.current.home(),
    });
    gestures.current = bound;
    return () => bound.dispose();
  }, []);
  return gestures;
}
