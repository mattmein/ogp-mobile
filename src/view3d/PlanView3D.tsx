/** The plan as a small model. Takes the same props as the flat view and is loaded on demand. */
import { Color, Vector3 } from 'three';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isIn } from '../core/areas';
import { boundsOf, boundsOfArea, drawables, ringOf } from '../core/geometry';
import { rawsOf } from '../core/plan';
import type { ActivityKind, IsoDate } from '../core/types';
import { translator } from '../i18n';
import { recall, remember } from '../store/settings';
import { type PlanViewProps, RoundButton } from '../ui/PlanView';
import { buildGround, growPlants, Nursery, spotsOf } from './garden';
import { heightOf } from './heights';
import { type Hit, Stage } from './stage';
import { LEVELS } from './style';
import { Tuner } from './tuner';

const SLICE = 8; // ms of work between two looks at what the fingers do

/** How much detail this device can draw: found out once, kept while the app is open and for the next visit. */
const tuner = new Tuner(recall('detail'));

/** Goes through the steps in short pieces. Null if it was given up on the way. */
async function inSlices<T>(steps: Generator<void, T>, isOver: () => boolean): Promise<T | null> {
  let begun = performance.now();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (performance.now() - begun < SLICE) continue;
    await new Promise((done) => setTimeout(done));
    if (isOver()) {
      steps.return(null as T); // clears away what it has begun
      return null;
    }
    begun = performance.now();
  }
}

export default function PlanView3D(props: PlanViewProps & { day: IsoDate; onError: (error: unknown) => void }) {
  const { plan, lang, area, highlights, absent, selectedId, onSelect, day, onError } = props;
  const t = translator(lang);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const nursery = useRef(new Nursery());
  const [isBroken, setBroken] = useState(false);
  const [isGrowing, setGrowing] = useState(true);
  const [level, setLevel] = useState(tuner.level);
  const style = LEVELS[level] ?? LEVELS[0];
  const tapped = useRef((_: Hit) => {});
  tapped.current = (hit) => onSelect(hit?.id ?? null);

  const shapes = useMemo(() => drawables(plan), [plan]);
  const spots = useMemo(() => spotsOf(plan, shapes, day), [plan, shapes, day]);
  const sheet = { minX: 0, minY: 0, maxX: plan.canvas.width, maxY: plan.canvas.height };

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let own: Stage;
    try {
      own = new Stage(element, (hit) => tapped.current(hit), () => {
        tuner.giveWay();
        remember('detail', tuner.note);
        setLevel(tuner.level);
      });
    } catch {
      setBroken(true);
      return;
    }
    stage.current = own;
    const fit = () => own.resize(element.clientWidth, element.clientHeight);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => {
      observer.disconnect();
      stage.current = null;
      own.dispose();
      nursery.current.dispose();
    };
  }, []);

  /** A new one whenever anything changes that the ground depends on. */
  const ground = useMemo(() => () => buildGround(plan, shapes, day, style), [plan, shapes, style]);
  const laid = useRef<typeof ground | null>(null);
  useEffect(() => {
    const own = stage.current;
    if (!own) return;
    // Beside one open bed the other plants are not drawn, so they need no room either.
    const raws = rawsOf(plan);
    const tops = shapes.filter((d) => d.category === 'house').flatMap((d) => {
      const top = heightOf(raws.get(d.id) ?? {}, day) ?? 0;
      return ringOf(d).map(({ x, y }) => new Vector3(x, y, top));
    });
    own.setSpots(new Map([...spots].filter(([id]) => isIn(area, plan.plantById.get(id)))), tops);
    const layGround = () => {
      if (laid.current === ground) return;
      laid.current = ground;
      own.setStyle(style);
      own.setGround(ground(), boundsOf(shapes) ?? sheet);
    };
    const colors = canvas.current && getComputedStyle(canvas.current);
    const colorOf = (kind: ActivityKind) => new Color(colors?.getPropertyValue(`--act-${kind}`).trim() || '#a3cf9b');
    const options = { day, highlights, absent, area, colorOf, style };
    // The garden one sees stays until the new one is grown; only at first there is none.
    if (!laid.current) layGround();
    let isOver = false;
    const setBusy = (isBusy: boolean) => {
      own.isBuilding = isBusy;
      setGrowing(isBusy);
    };
    let timing = 0;
    /** Once the garden is there: is this the right level for this device? */
    const findLevel = () => {
      const ms = own.time();
      const isOther = ms !== null && tuner.time(ms);
      remember('detail', tuner.note);
      if (isOther) setLevel(tuner.level); // and the garden grows once more
      else setBusy(false);
    };
    setBusy(true);
    if (tuner.wantsTiming) remember('detail', tuner.note);
    inSlices(growPlants(plan, spots, { ...options, nursery: nursery.current }), () => isOver).then((plants) => {
      if (!plants) return;
      if (isOver) return plants.dispose();
      layGround();
      own.setPlants(plants);
      nursery.current.tidy();
      if (tuner.wantsTiming) timing = requestAnimationFrame(findLevel);
      else setBusy(false);
    }).catch(onError);
    return () => {
      isOver = true;
      cancelAnimationFrame(timing);
      setBusy(false);
    };
  }, [plan, spots, day, highlights, absent, area, ground]);

  const target = (area && boundsOfArea(shapes, plan, area)) || boundsOf(shapes) || sheet;
  const lastFocus = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const isFirst = lastFocus.current === undefined;
    if (lastFocus.current === area) stage.current?.refit(target);
    else stage.current?.fit(target, !isFirst);
    lastFocus.current = area;
  }, [area, Object.values(target).join()]);

  useEffect(() => {
    const spot = spots.get(selectedId ?? '');
    const bed = shapes.find((d) => d.id === selectedId && d.role === 'bed');
    if (spot) stage.current?.setMark({ kind: 'plant', spot });
    else if (bed) {
      const top = heightOf(rawsOf(plan).get(bed.id) ?? {}, day) ?? 0;
      const ring = bed.kind === 'polyline' ? bed.points : ringOf(bed);
      stage.current?.setMark({ kind: 'bed', ring, z: bed.objectType === 'TRELLIS' ? 0 : top });
    } else stage.current?.setMark(null);
  }, [selectedId, spots, shapes]);

  if (isBroken) return <p class="pv-broken muted">{t('no3d')}</p>;
  return (
    <div class={`pv${style.isFine ? ' is-fine' : ''}`} aria-busy={isGrowing} data-level={level}>
      <canvas ref={canvas} class="pv-canvas" tabIndex={0} role="img" aria-label={t('gardenPlan3d')} />
      {isGrowing && <p class="pv-growing" role="status">{t('growing')}</p>}
      <div class="pv-buttons">
        <RoundButton label={t('zoomIn')} icon="M12 5v14M5 12h14" onClick={() => stage.current?.zoomBy(1.6)} />
        <RoundButton label={t('zoomOut')} icon="M5 12h14" onClick={() => stage.current?.zoomBy(1 / 1.6)} />
        <RoundButton label={t('fit')} icon="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" onClick={() => stage.current?.fit(target, true)} />
      </div>
    </div>
  );
}
