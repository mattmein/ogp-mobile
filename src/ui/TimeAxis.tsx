import type { ComponentChildren, CSSProperties, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { IsoDate, Lang, Task, WorkKind } from '../core/types';
import { activityNames, formatMonth, monthName } from '../i18n';
import { isInView, kindsByMonth, type Month, monthIndex, MONTHS_IN_VIEW } from './timeline';

/** Where the axis stands: the month at its left edge, with fractions. Kept while a view is away. */
export type Place = { current: number | null };

/** Half a month is cut off on both sides: one sees that there is more to swipe to. */
const BEFORE = 2.5;

/** Swiping is the browser's own scrolling; this only keeps the place and brings a month into view. */
export function useTimeScroll(years: number[], shown: Month, place: Place) {
  const ref = useRef<HTMLDivElement>(null);
  const origin = monthIndex({ year: years[0] ?? shown.year, month: 1 });
  const at = useRef(place.current ?? monthIndex(shown) - BEFORE);
  const width = useRef(0);

  const stay = () => {
    const box = ref.current;
    if (!box) return;
    width.current = box.clientWidth;
    box.scrollLeft = ((at.current - origin) * box.clientWidth) / MONTHS_IN_VIEW;
  };
  // A turned phone, or a plan with earlier years after a sync: the same months stay on the screen.
  useLayoutEffect(() => {
    stay();
    const observer = new ResizeObserver(stay);
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [origin]);

  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    const box = ref.current;
    const index = monthIndex(shown);
    if (!box || isInView(index, at.current)) return;
    box.scrollTo({
      left: ((index - BEFORE - origin) * box.clientWidth) / MONTHS_IN_VIEW,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [shown]);

  const onScroll = () => {
    const box = ref.current;
    if (!box || box.clientWidth !== width.current) return; // moved by a new width, not by a finger
    at.current = origin + (box.scrollLeft * MONTHS_IN_VIEW) / box.clientWidth;
    place.current = at.current;
  };
  return { ref, onScroll, origin, at };
}

/** The months of all years in one line, with a rule and the new number at every New Year. */
export function TimeAxis(props: {
  years: number[];
  shown: Month;
  thisMonth: Month;
  kinds?: Map<number, WorkKind[]>;
  lang: Lang;
  onPick: (month: Month) => void;
}) {
  const { years, kinds, lang } = props;
  const [shown, now] = [monthIndex(props.shown), monthIndex(props.thisMonth)];
  return (
    <div class="axis">
      {years.map((year) => (
        <div key={year} class="axis-year" role="group" aria-label={String(year)}>
          <span class="year-name">{year}</span>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => {
            const index = monthIndex({ year, month });
            const own = kinds?.get(index) ?? [];
            const names = own.map((kind) => activityNames[lang][kind]).join(', ');
            return (
              <button
                key={month}
                type="button"
                class={`month${index === now ? ' now' : ''}`}
                aria-pressed={index === shown}
                aria-label={`${formatMonth(year, month, lang)}${names ? `: ${names}` : ''}`}
                onClick={() => props.onPick({ year, month })}
              >
                <span class="month-name wide">{monthName(month, lang, 'short').replace('.', '')}</span>
                <span class="month-name tight">{monthName(month, lang, 'narrow')}</span>
                {kinds && (
                  <span class="ticks">
                    {own.map((kind) => (
                      <i key={kind} class={`act-${kind}`} />
                    ))}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** What scrolls sideways: as wide as all its years. */
export function TimeScroller(props: {
  class: string;
  scroller: RefObject<HTMLDivElement | null>;
  years: number[];
  onScroll: () => void;
  children: ComponentChildren;
}) {
  const style: CSSProperties = { '--months': props.years.length * 12 };
  return (
    <div class={`time ${props.class}`} ref={props.scroller} onScroll={props.onScroll}>
      <div class="time-line" style={style}>
        {props.children}
      </div>
    </div>
  );
}

/** The months to swipe through, each with the colours of what is to do. A tap chooses one. */
export function MonthStrip(props: {
  years: number[];
  shown: Month;
  thisMonth: Month;
  place: Place;
  tasks: Task[];
  /** Days of the gardener's own tasks. */
  ownDays: IsoDate[];
  lang: Lang;
  onPick: (month: Month) => void;
}) {
  const { years, shown, tasks, ownDays } = props;
  const { ref, onScroll } = useTimeScroll(years, shown, props.place);
  const kinds = useMemo(() => kindsByMonth(tasks, ownDays), [tasks, ownDays]);
  return (
    <TimeScroller class="strip" scroller={ref} years={years} onScroll={onScroll}>
      <TimeAxis
        years={years}
        shown={shown}
        thisMonth={props.thisMonth}
        kinds={kinds}
        lang={props.lang}
        onPick={props.onPick}
      />
    </TimeScroller>
  );
}
