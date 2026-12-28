import type { CSSProperties } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { Area } from '../core/areas';
import { ACTIVITY_KINDS } from '../core/calendar';
import type { IsoDate, Lang, PlanModel, Task } from '../core/types';
import { activityNames, formatDate, formatRange, type T } from '../i18n';
import { FrostNote } from './CalendarView';
import { ActivityIcon, UiIcon } from './icons';
import { calendarRow } from './rows';
import { Sheet } from './Sheet';
import { TaskRow } from './TaskRow';
import type { Ticks } from './tasks';
import { type Place, TimeAxis, TimeScroller, useTimeScroll } from './TimeAxis';
import { type BarRow, barRows, frostDays, type Month, MONTHS_IN_VIEW, positionOf } from './timeline';

const at = (position: number): CSSProperties => ({ '--at': position });

/** The desktop's bar chart: a row per species, the months to swipe through, no cut at New Year. */
export function YearView(props: {
  plan: PlanModel;
  /** The dates of all these years, already narrowed to the area. */
  tasks: Task[];
  years: number[];
  shown: Month;
  thisMonth: Month;
  today: IsoDate;
  place: Place;
  area: Area;
  ticks: Ticks;
  lang: Lang;
  t: T;
  onPickMonth: (month: Month) => void;
  onShowTask: (task: Task) => void;
}) {
  const { plan, tasks, years, area, lang, t } = props;
  const { ref, onScroll, origin, at: edge } = useTimeScroll(years, props.shown, props.place);
  const rows = useMemo(() => barRows(plan, tasks, lang, area), [plan, tasks, lang, area]);
  const kinds = ACTIVITY_KINDS.filter((kind) => tasks.some((task) => task.kind === kind));
  const [open, setOpen] = useState<{ row: BarRow; from: number } | null>(null);

  const { last, first } = frostDays(plan, years[0] ?? props.shown.year);
  const frost = { last: last ? formatDate(last, lang) : '', first: first ? formatDate(first, lang) : '' };
  const frostText = t(last && first ? 'frostBoth' : last ? 'frostUntil' : 'frostFrom', frost);

  /** What of this species is on the screen; a species with bars further off shows them all. */
  const openTasks = () => {
    if (!open) return [];
    const own = [...open.row.tasks].sort((a, b) => a.start.localeCompare(b.start));
    const visible = own.filter(
      ({ start, end }) => positionOf(end) >= open.from && positionOf(start) < open.from + MONTHS_IN_VIEW,
    );
    return visible.length ? visible : own;
  };

  return (
    <>
      {rows.length > 0 && (
        <div class="chart-legend">
          {kinds.map((kind) => (
            <span key={kind}>
              <i class={`act-${kind}`}>
                <ActivityIcon kind={kind} size={14} />
              </i>
              {activityNames[lang][kind]}
            </span>
          ))}
          <span>
            <i class="line today" />
            {t('today')}
          </span>
          {(last || first) && (
            <span>
              <i class="line frost" />
              {frostText}
            </span>
          )}
        </div>
      )}
      <TimeScroller class="chart-scroll" scroller={ref} years={years} onScroll={onScroll}>
        <TimeAxis
          years={years}
          shown={props.shown}
          thisMonth={props.thisMonth}
          lang={lang}
          onPick={props.onPickMonth}
        />
        <div class="chart">
          {years.map((year, i) => {
            const days = frostDays(plan, year);
            return (
              <div key={year} aria-hidden="true">
                {i > 0 && <i class="rule new-year" style={at(i * 12)} />}
                {[days.last, days.first].map(
                  (day, n) => day && <i key={n} class="rule frost" style={at(positionOf(day) - origin)} />,
                )}
              </div>
            );
          })}
          <i class="rule today" style={at(positionOf(props.today) - origin)} aria-hidden="true" />
          <ul>
            {rows.map((row) => (
              <li key={row.key}>
                <button type="button" class="bars" onClick={() => setOpen({ row, from: edge.current })}>
                  <span class="bars-name">{row.label}</span>
                  <span class="lanes" style={{ '--lanes': row.lanes } as CSSProperties}>
                    {row.bars.map((bar) => {
                      const isDone = props.ticks.statusOf(bar.id) === 'done';
                      return (
                        <i
                          key={bar.id}
                          class={`work act-${bar.kind}${isDone ? ' done' : ''}`}
                          style={
                            {
                              '--at': bar.middle - origin,
                              '--long': bar.length,
                              '--lane': bar.lane,
                            } as CSSProperties
                          }
                        >
                          {isDone ? <UiIcon name="check" size={14} /> : <ActivityIcon kind={bar.kind} size={14} />}
                        </i>
                      );
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div class="list chart-notes">
          <FrostNote plan={plan} area={area} lang={lang} t={t} />
          {!tasks.length && <p class="empty muted">{t('noTimes')}</p>}
        </div>
      </TimeScroller>
      {open && (
        <Sheet title={open.row.label} closeLabel={t('close')} onClose={() => setOpen(null)}>
          <ul class="when">
            {openTasks().map((task) => {
              const { label, count, places, others } = calendarRow(plan, task, lang, area);
              const title = activityNames[lang][task.kind];
              const show = () => {
                setOpen(null);
                props.onShowTask(task);
              };
              return (
                <TaskRow
                  key={task.id}
                  {...{ id: task.id, canTick: task.kind !== 'bloom', title, ticks: props.ticks, lang, t }}
                  name={`${label}: ${title}`}
                  hint={t('showInPlan')}
                  onOpen={count ? show : null}
                  badge={
                    <span class={`badge act-${task.kind}`}>
                      <ActivityIcon kind={task.kind} />
                    </span>
                  }
                >
                  <span class="row-date">{formatRange(task.start, task.end, lang, true)}</span>
                  {places.length > 0 && <span class="row-sub">{places.join(', ')}</span>}
                  {others > 0 && <span class="row-sub">{t('others', { n: others })}</span>}
                </TaskRow>
              );
            })}
          </ul>
        </Sheet>
      )}
    </>
  );
}
