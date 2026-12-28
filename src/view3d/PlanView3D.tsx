/** The plan as a small model. Takes the same props as the flat view and is loaded on demand. */
import { Color } from 'three';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isIn } from '../core/areas';
import { boundsOf, boundsOfArea, drawables } from '../core/geometry';
import { rawsOf } from '../core/plan';
import type { ActivityKind, IsoDate } from '../core/types';
import { translator } from '../i18n';
import { type PlanViewProps, RoundButton } from '../ui/PlanView';
import { buildGround, buildPlants, ringOf, spotsOf } from './garden';
import { heightOf } from './heights';
import { type Hit, Stage } from './stage';

export default function PlanView3D(props: PlanViewProps & { day: IsoDate }) {
  const { plan, lang, area, highlights, absent, selectedId, onSelect, day } = props;
  const t = translator(lang);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [isBroken, setBroken] = useState(false);
  const tapped = useRef((_: Hit) => {});
  tapped.current = (hit) => onSelect(hit?.id ?? null);

  const shapes = useMemo(() => drawables(plan), [plan]);
  const spots = useMemo(() => spotsOf(plan, shapes, day), [plan, shapes, day]);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let own: Stage;
    try {
      own = new Stage(element, (hit) => tapped.current(hit));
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
    };
  }, []);

  const sheet = { minX: 0, minY: 0, maxX: plan.canvas.width, maxY: plan.canvas.height };
  useEffect(() => {
    stage.current?.setGround(buildGround(plan, shapes, day), boundsOf(shapes) ?? sheet);
  }, [plan, shapes]);
  useEffect(() => {
    const style = canvas.current && getComputedStyle(canvas.current);
    const colorOf = (kind: ActivityKind) => new Color(style?.getPropertyValue(`--act-${kind}`).trim() || '#a3cf9b');
    // Beside one open bed the other plants are not drawn, so they need no room either.
    const isShown = (id: string) => isIn(area, plan.plantById.get(id));
    const inView = new Map([...spots].filter(([id]) => isShown(id)));
    stage.current?.setPlants(buildPlants(plan, spots, { day, highlights, absent, area, colorOf }), inView);
  }, [plan, spots, day, highlights, absent, area]);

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
    <div class="pv">
      <canvas ref={canvas} class="pv-canvas" tabIndex={0} role="img" aria-label={t('gardenPlan3d')} />
      <div class="pv-buttons">
        <RoundButton label={t('zoomIn')} icon="M12 5v14M5 12h14" onClick={() => stage.current?.zoomBy(1.6)} />
        <RoundButton label={t('zoomOut')} icon="M5 12h14" onClick={() => stage.current?.zoomBy(1 / 1.6)} />
        <RoundButton label={t('fit')} icon="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" onClick={() => stage.current?.fit(target, true)} />
      </div>
    </div>
  );
}
