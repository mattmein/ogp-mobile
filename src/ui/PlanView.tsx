/** The plan as a calm picture: read only, with pan, zoom and one selectable thing at a time. */
import type { VNode } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  type Bounds,
  boundsOf,
  boundsOfBed,
  type Drawable,
  drawables,
  hitTest,
  middleOf,
  type Point,
} from '../core/geometry';
import { bedLabel, plantLabel } from '../core/names';
import type { ActivityKind, Lang, PlanModel } from '../core/types';
import { translator } from '../i18n';
import { clampView, fitTo, panBy, type Size, toContent, useGestures, type View } from './gestures';
import './planview.css';

export interface PlanViewProps {
  plan: PlanModel;
  lang: Lang;
  /** Show and fit this bed, dim everything else; null = whole garden. */
  focusBedId: string | null;
  /** Plants with something to do in the shown month → colour class. */
  highlights: Map<string, ActivityKind[]>;
  /** Plants not in the ground in the shown month: drawn as a faint outline. */
  absent: ReadonlySet<string>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export interface Pin extends Point {
  id: string;
}
interface PinProps {
  /** Notes of the journal: only the flat view shows them. */
  pins: Pin[];
  onPin: (id: string) => void;
  /** While somebody chooses a place: takes every tap, with what lies there. */
  onPlace: ((at: Point, id: string | null) => void) | null;
}

const PADDING = 26; // px around what is fitted
/** A pin on the screen, its tip at 0/0, and how far around it a finger still means it. */
const PIN = 'M0 0C-5-6.500-8-10.500-8-15a8 8 0 1 1 16 0C8-10.500 5-6.500 0 0Z';
const PIN_BOX = { side: 13, top: 27, bottom: 4 }; // px
const MAX_FIT = 3; // px per cm: a single pot does not fill the screen
const MAX_SCALE = 12;
/** Below this radius on screen a finger cannot aim at a plant: its bed takes the tap. */
const AIMABLE = 7;

/** The one place where the plan's Y (up) becomes the screen's Y (down). */
const flip = (box: Bounds): Bounds => ({ ...box, minY: -box.maxY, maxY: -box.minY });
const path = (points: Point[]) => points.map((p) => `${p.x},${-p.y}`).join(' ');

function outline(d: Drawable, props: Record<string, string>): VNode | null {
  switch (d.kind) {
    case 'circle':
      return <circle cx={d.center.x} cy={-d.center.y} r={d.radius} {...props} />;
    case 'ellipse': {
      const { x, y } = d.center;
      const turn = `rotate(${-d.angle} ${x} ${-y})`;
      return <ellipse cx={x} cy={-y} rx={d.rx} ry={d.ry} transform={turn} {...props} />;
    }
    case 'polygon':
      return <polygon points={path(d.points)} {...props} />;
    case 'polyline':
      return <polyline points={path(d.points)} {...props} />;
    default:
      return null; // text is a label
  }
}

const radiusOf = (d: Drawable): number => (d.kind === 'circle' ? d.radius : 50);

interface Look {
  highlights: PlanViewProps['highlights'];
  absent: PlanViewProps['absent'];
  /** The scale in rough steps: small plants lose their rim on the way out. */
  scale: number;
}

/** The colours somebody has given an object, over those of its class. */
function ownStyle({ fill, line, kind, category }: Drawable): string {
  const share = category === 'glass' ? 0.3 : 1; // what grows under it stays visible
  return [
    fill && kind !== 'polyline' && `fill: ${fill.color}; fill-opacity: ${(fill.opacity * share).toFixed(2)}`,
    line && `stroke: ${line.color}; stroke-opacity: ${line.opacity.toFixed(2)}`,
  ].filter(Boolean).join('; ');
}

function draw(d: Drawable, index: number, look: Look): VNode | null {
  const key = d.id || index;
  const data = { 'data-id': d.id, 'data-kind': d.role ?? d.category };
  const base = `pv-${d.category}`;
  if (d.kind === 'polyline') {
    const width = d.strokeWidth;
    // A path is as wide as it is; a fence is a fine line at every zoom.
    if (width <= 10) return <g key={key}>{outline(d, { ...data, class: `${base} pv-thin`, style: ownStyle(d) })}</g>;
    return (
      <g key={key} class={`${base} pv-wide`} {...data}>
        {outline(d, { class: 'pv-rim', style: `stroke-width: ${width}px` })}
        {outline(d, { style: `stroke-width: ${width - 3}px; ${ownStyle(d)}` })}
      </g>
    );
  }
  if (d.role !== 'plant') {
    const isBed = d.role === 'bed' ? ' pv-is-bed' : '';
    return <g key={key}>{outline(d, { ...data, class: base + isBed, style: ownStyle(d) })}</g>;
  }
  const [first, second] = look.highlights.get(d.id) ?? [];
  const state = first ? ' is-active' : look.absent.has(d.id) ? ' is-absent' : '';
  const tiny = (radius: number) => (radius * look.scale < 4 ? ' is-tiny' : '');
  return (
    <g key={key}>
      {outline(d, {
        ...data,
        class: `pv-plant ${base}${state}${tiny(radiusOf(d))}`,
        style: first ? `--act: var(--act-${first})` : d.fill ? `--green: ${d.fill.color}` : '',
      })}
      {second && d.kind === 'circle' && (
        <circle
          cx={d.center.x}
          cy={-d.center.y}
          r={d.radius / 2}
          class={`pv-second${tiny(d.radius / 2)}`}
          style={`--act: var(--act-${second})`}
        />
      )}
    </g>
  );
}

// --- labels --------------------------------------------------------------------------

interface Label {
  text: string;
  kind: 'bed' | 'plant' | 'faded' | 'note';
  /** Its middle (a note: its top left corner) in centimetres, Y down. */
  at: Point;
  size: number;
  /** Degrees clockwise on screen. */
  turn: number;
}
interface LabelSource extends Pick<PlanViewProps, 'plan' | 'lang' | 'highlights' | 'selectedId'> {
  shown: Drawable[];
  scale: number;
}

const LINE = 15; // px
/** Pixels between two labels with the same text: rows of one crop, and single trees. */
const REPEAT = { inBed: 170, alone: 50 };
const widthOf = (text: string, size: number) => text.length * size * 0.56 + 4;
const overlaps = (a: Bounds, b: Bounds, gap: number) =>
  a.minX < b.maxX + gap && a.maxX > b.minX - gap && a.minY < b.maxY + gap && a.maxY > b.minY - gap;

/**
 * Which names fit at this scale. The first come first: the selected thing, beds, plants
 * with work to do, the rest. A species in a bed is named once, near its middle.
 */
function layoutLabels({ plan, lang, highlights, selectedId, shown, scale }: LabelSource): Label[] {
  const labels: Label[] = [];
  const taken: (Bounds & { text: string })[] = [];

  /** Sizes and boxes are pixels of a plan whose origin is the plan's origin. */
  const add = (
    label: Omit<Label, 'at'>,
    box: Bounds,
    isForced = false,
    repeat = REPEAT.inBed,
  ): boolean => {
    const isBlocked = taken.some(
      (t) => overlaps(t, box, 2) || (t.text === label.text && overlaps(t, box, repeat)),
    );
    if (isBlocked && !isForced) return false;
    taken.push({ ...box, text: label.text });
    const at = label.kind === 'note' ? { x: box.minX, y: box.minY } : middleOf(box);
    labels.push({ ...label, at: { x: at.x / scale, y: at.y / scale } });
    return true;
  };
  const around = (x: number, y: number, w: number, h: number): Bounds => ({
    minX: x - w / 2,
    maxX: x + w / 2,
    minY: y - h / 2,
    maxY: y + h / 2,
  });
  const pixels = (d: Drawable): Bounds => {
    const box = flip(boundsOf([d]));
    return {
      minX: box.minX * scale,
      minY: box.minY * scale,
      maxX: box.maxX * scale,
      maxY: box.maxY * scale,
    };
  };

  const beds = shown.filter((d) => d.role === 'bed').map((d) => ({ d, box: pixels(d) }));
  const nameBed = (d: Drawable, isForced: boolean) => {
    const bed = plan.bedById.get(d.id);
    if (!bed) return;
    const text = bedLabel(bed, lang);
    const size = 12;
    const width = widthOf(text, size);
    const box = pixels(d);
    const { x, y } = middleOf(box);
    const [w, h] = [box.maxX - box.minX, box.maxY - box.minY];
    // The width is an estimate, and a name may stick out a little where nothing else is.
    const isTooWide = width > w * 1.15;
    const isUpright = isTooWide && width <= h && !isForced;
    if (isTooWide && !isUpright && !isForced) return;
    const label = { text, kind: 'bed', size, turn: isUpright ? -90 : 0 } as const;
    const inside = around(x, y, isUpright ? LINE : width, isUpright ? width : LINE);
    // Beside its plants, not on top of them; an empty bed carries its name itself.
    const beside = isUpright
      ? [around(box.minX - 8, y, LINE, width), around(box.maxX + 8, y, LINE, width)]
      : [around(x, box.minY - 8, width, LINE), around(x, box.maxY + 8, width, LINE)];
    const free = beside.filter((at) => !beds.some((b) => b.d !== d && overlaps(b.box, at, -4)));
    const isEmpty = !bed.plantIds.length && (isUpright ? w : h) >= LINE;
    const places = isEmpty ? [inside] : [...free, inside];
    if (!places.some((at) => add(label, at)) && isForced) add(label, places[0] ?? inside, true);
  };

  const namePlant = (d: Drawable, text: string, crowd: Point | null, isForced = false) => {
    const isFaded = highlights.size > 0 && !highlights.has(d.id) && !isForced;
    const size = 11;
    const width = widthOf(text, size);
    const box = pixels(d);
    const label = { text, kind: isFaded ? 'faded' : 'plant', size, turn: 0 } as const;
    const { x, y } = crowd ? { x: crowd.x * scale, y: -crowd.y * scale } : middleOf(box);
    const isInside = crowd || box.maxX - box.minX >= width * 0.6;
    const repeat = plan.plantById.get(d.id)?.bedId ? REPEAT.inBed : REPEAT.alone;
    add(label, around(x, isInside ? y : box.maxY + 7, width, LINE), isForced, repeat);
  };

  const plants = shown.filter((d) => d.role === 'plant');
  const middles = new Map(plants.map((d) => [d, middleOf(boundsOf([d]))]));
  const nameOf = (d: Drawable) => {
    const plant = plan.plantById.get(d.id);
    return plant ? plantLabel(plant, lang) : '';
  };

  const selected = shown.find((d) => d.id === selectedId);
  if (selected?.role === 'plant') namePlant(selected, nameOf(selected), null, true);
  if (selected?.role === 'bed') nameBed(selected, true);
  for (const d of shown) if (d.role === 'bed' && d !== selected) nameBed(d, false);

  for (const d of shown) {
    if (d.kind !== 'text' || d.em * scale < 7) continue;
    const size = Math.min(12, d.em * scale);
    const longest = Math.max(...d.lines.map((line) => line.length));
    const [x, y] = [d.anchor.x * scale, -d.anchor.y * scale];
    const box = {
      minX: x,
      minY: y,
      maxX: x + longest * size * 0.5,
      maxY: y + d.lines.length * size * 1.25,
    };
    add({ text: d.lines.join('\n'), kind: 'note', size, turn: -d.angle }, box);
  }

  const crowds = new Map<string, Drawable[]>();
  for (const d of plants) {
    const bedId = plan.plantById.get(d.id)?.bedId;
    const key = `${bedId ?? d.id}\n${nameOf(d)}`;
    crowds.set(key, [...(crowds.get(key) ?? []), d]);
  }
  const byWork = (list: Drawable[]) => (list.some((d) => highlights.has(d.id)) ? 0 : 1);
  for (const list of [...crowds.values()].sort((a, b) => byWork(a) - byWork(b))) {
    const box = boundsOf(list);
    const [first] = list;
    if (!box || !first) continue;
    const text = nameOf(first);
    const middle = middleOf(box);
    const distance = (d: Drawable) => {
      const p = middles.get(d) ?? middle;
      return Math.hypot(p.x - middle.x, p.y - middle.y);
    };
    const wide = (box.maxX - box.minX) * scale >= widthOf(text, 11) * 0.9;
    if (list.length > 1 && wide) {
      const nearest = list.reduce((a, b) => (distance(b) < distance(a) ? b : a));
      // Between its own rows is fine, on top of another species is not.
      const isForeign = plants.some(
        (d) => !list.includes(d) && distance(d) < radiusOf(d) + LINE / 2 / scale,
      );
      namePlant(nearest, text, isForeign ? (middles.get(nearest) ?? middle) : middle);
    }
    for (const d of list) if (radiusOf(d) * scale >= 13) namePlant(d, text, null);
  }
  return labels;
}

function LabelView({ label, scale }: { label: Label; scale: number }) {
  const { at, size, turn, text, kind } = label;
  // Constant size on screen; while a gesture runs the names simply grow with the plan.
  return (
    <text
      class={`pv-label pv-label-${kind}`}
      transform={`translate(${at.x} ${at.y}) scale(${1 / scale}) rotate(${turn})`}
      font-size={size}
      dy={kind === 'note' ? undefined : '.35em'}
    >
      {kind === 'note'
        ? text.split('\n').map((line, i) => (
            <tspan key={i} x="0" dy={i ? '1.25em' : '1em'}>
              {line}
            </tspan>
          ))
        : text}
    </text>
  );
}

// --- the view ------------------------------------------------------------------------

function ScaleBar({ scale }: { scale: number }) {
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  const length = steps.findLast((cm) => cm * scale <= 90) ?? 10;
  return (
    <div class="pv-scale" aria-hidden="true">
      <span>{length < 100 ? `${length} cm` : `${length / 100} m`}</span>
      <i style={{ width: `${length * scale}px` }} />
    </div>
  );
}

export function RoundButton(props: { label: string; icon: string; onClick: () => void }) {
  return (
    <button type="button" class="pv-button" aria-label={props.label} onClick={props.onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={props.icon} />
      </svg>
    </button>
  );
}

export function PlanView(props: PlanViewProps & PinProps) {
  const { pins, onPin, onPlace } = props;
  const { plan, lang, focusBedId, highlights, absent, selectedId, onSelect } = props;
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  /** True until the user moves the view: only then a new size may fit it again. */
  const isFitted = useRef(true);
  const lastFocus = useRef<string | null | undefined>(undefined);
  const lastSize = useRef<Size>({ width: 0, height: 0 });
  const [scale, setScale] = useState(1);
  const roughScale = 2 ** Math.round(Math.log2(scale));

  const all = useMemo(() => drawables(plan), [plan]);
  const { back, front } = useMemo(() => {
    if (!focusBedId) return { back: [], front: all };
    const members = new Set([focusBedId, ...(plan.bedById.get(focusBedId)?.plantIds ?? [])]);
    return {
      back: all.filter((d) => !members.has(d.id)),
      front: all.filter((d) => members.has(d.id)),
    };
  }, [all, plan, focusBedId]);
  const { whole, target } = useMemo(() => {
    const sheet = { minX: 0, minY: 0, maxX: plan.canvas.width, maxY: plan.canvas.height };
    const garden = boundsOf(all) ?? sheet;
    const bed = focusBedId ? boundsOfBed(all, plan, focusBedId) : null;
    return { whole: flip(garden), target: flip(bed ?? garden) };
  }, [all, plan, focusBedId]);

  const frame = (size: Size) => {
    const { scale: home } = fitTo(whole, size, PADDING, MAX_FIT);
    lastSize.current = size;
    gestures.current?.setFrame(size, whole, { min: home * 0.8, max: MAX_SCALE });
  };
  const fit = (animated: boolean) => {
    isFitted.current = true;
    gestures.current?.show(fitTo(target, lastSize.current, PADDING, MAX_FIT), animated);
  };

  const gestures = useGestures(canvas, {
    draw({ x, y, scale: s }: View) {
      scene.current?.setAttribute('transform', `translate(${x} ${y}) scale(${s})`);
    },
    rest: (view) => setScale(view.scale),
    moved() {
      isFitted.current = false;
    },
    home: () => fit(true),
    tap(at, isMouse) {
      const view = gestures.current?.view();
      if (!view) return;
      const p = toContent(view, at);
      const canAim = (d: Drawable) =>
        focusBedId !== null ||
        isMouse ||
        !plan.plantById.get(d.id)?.bedId ||
        radiusOf(d) * view.scale >= AIMABLE;
      const id = hitTest(front.filter(canAim), p.x, -p.y, (isMouse ? 3 : 12) / view.scale);
      if (onPlace) return onPlace({ x: p.x, y: -p.y }, id);
      const pin = pins.findLast(({ x, y }) => {
        const [dx, dy] = [(p.x - x) * view.scale, (p.y + y) * view.scale];
        return Math.abs(dx) <= PIN_BOX.side && dy >= -PIN_BOX.top && dy <= PIN_BOX.bottom;
      });
      if (pin) onPin(pin.id);
      else onSelect(id);
    },
  });

  const targetKey = Object.values(target).join();
  useLayoutEffect(() => {
    if (!root.current) return;
    const isFirst = lastFocus.current === undefined;
    const isNewFocus = lastFocus.current !== focusBedId;
    lastFocus.current = focusBedId;
    frame({ width: root.current.clientWidth, height: root.current.clientHeight });
    // The same plan after a sync must not take the view out of the user's hands.
    if (isNewFocus || isFitted.current) fit(!isFirst);
  }, [focusBedId, targetKey]);

  const resized = useRef(() => {});
  resized.current = () => {
    if (!root.current) return;
    const size = { width: root.current.clientWidth, height: root.current.clientHeight };
    const { width, height } = lastSize.current;
    if (size.width === width && size.height === height) return;
    frame(size);
    const view = gestures.current?.view();
    if (isFitted.current || !view) fit(false);
    else {
      const kept = panBy(view, (size.width - width) / 2, (size.height - height) / 2);
      gestures.current?.show(clampView(kept, whole, size), false);
    }
  };
  useLayoutEffect(() => {
    if (!root.current) return;
    const observer = new ResizeObserver(() => resized.current());
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  const shapes = useMemo(() => {
    const look = { highlights, absent, scale: roughScale };
    return (
      <>
        {back.map((d, i) => draw(d, i, look))}
        {focusBedId && <rect class="pv-veil" x="-1e5" y="-1e5" width="2e5" height="2e5" />}
        {front.map((d, i) => draw(d, i, look))}
      </>
    );
  }, [back, front, focusBedId, highlights, absent, roughScale]);
  const labels = useMemo(
    () =>
      layoutLabels({ plan, lang, highlights, selectedId, shown: front, scale }).map((label, i) => (
        <LabelView key={i} label={label} scale={scale} />
      )),
    [plan, lang, highlights, selectedId, front, scale],
  );
  const selected = front.find((d) => d.id && d.id === selectedId);

  const t = translator(lang);
  const bed = focusBedId ? plan.bedById.get(focusBedId) : undefined;
  const name = bed ? `${t('gardenPlan')}: ${bedLabel(bed, lang)}` : t('gardenPlan');
  return (
    <div class="pv" ref={root}>
      <svg
        ref={canvas}
        class={`pv-canvas${highlights.size ? ' has-active' : ''}`}
        role="img"
        aria-label={name}
        tabindex={0}
      >
        <g ref={scene}>
          {shapes}
          {selected && (
            <g class="pv-selected">
              {outline(selected, { class: 'pv-glow' })}
              {outline(selected, {})}
            </g>
          )}
          <g class="pv-labels">{labels}</g>
          {pins.map(({ id, x, y }) => (
            <g key={id} class="pv-pin" data-pin={id} transform={`translate(${x} ${-y}) scale(${1 / scale})`}>
              <path d={PIN} />
              <circle cy={-15} r={2.75} />
            </g>
          ))}
        </g>
      </svg>
      <ScaleBar scale={scale} />
      <div class="pv-buttons">
        <RoundButton
          label={t('zoomIn')}
          icon="M12 5v14M5 12h14"
          onClick={() => gestures.current?.zoomBy(1.6)}
        />
        <RoundButton
          label={t('zoomOut')}
          icon="M5 12h14"
          onClick={() => gestures.current?.zoomBy(1 / 1.6)}
        />
        <RoundButton
          label={t('fit')}
          icon="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"
          onClick={() => fit(true)}
        />
      </div>
    </div>
  );
}
