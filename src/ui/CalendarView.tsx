import { useMemo, useState } from 'preact/hooks';
import { type Area, isIn } from '../core/areas';
import { hasFrostDates, lacksFrost, tasksInMonth } from '../core/calendar';
import { speciesLabel } from '../core/names';
import type { ActivityKind, IsoDate, Lang, OwnTask, PlanModel, Task, WorkKind } from '../core/types';
import { activityNames, formatDate, formatMonth, formatRange, monthName, type T } from '../i18n';
import { ActivityIcon, UiIcon } from './icons';
import { type CalendarRow, calendarRow, calendarSections } from './rows';
import { OwnTaskRow, TaskRow } from './TaskRow';
import { monthTasks, type Ticks } from './tasks';
import type { Month } from './timeline';

/** In spring many a window closes on the same day: the month itself must stay in sight. */
const LATE_ROWS = 3;

/** Dates that are counted from the frost need one in the plan. */
export function FrostNote(props: { plan: PlanModel; area: Area; lang: Lang; t: T }) {
  const { plan, area, lang, t } = props;
  const names = useMemo(() => {
    const undated = plan.plants.filter((plant) => isIn(area, plant) && lacksFrost(plan, plant));
    return [...new Set(undated.map((plant) => speciesLabel(plant, lang)))].sort((a, b) => a.localeCompare(b, lang));
  }, [plan, area, lang]);
  if (!names.length) return null;
  if (!hasFrostDates(plan)) return <p class="note">{t('noFrost')}</p>;
  return <p class="note quiet">{t('noFrostFor', { names: names.join(', ') })}</p>;
}

/** The work of one month as a list, to be ticked off. */
export function CalendarView(props: {
  plan: PlanModel;
  /** The dates of all years to choose from, already narrowed to the area. */
  tasks: Task[];
  shown: Month;
  today: IsoDate;
  area: Area;
  ticks: Ticks;
  lang: Lang;
  t: T;
  onShow: (task: Task) => void;
  onAdd: () => void;
  onOwnTask: (task: OwnTask) => void;
}) {
  const { plan, tasks, shown, today, area, ticks, lang, t } = props;
  const { year, month } = shown;
  const { late, own, work } = useMemo(
    () => monthTasks(plan, tasksInMonth(tasks, year, month), { year, month }, today, area, ticks),
    [plan, tasks, year, month, today, area, ticks],
  );
  const sections = useMemo(() => calendarSections(plan, work, lang, area), [plan, work, area, lang]);
  const [allLate, setAllLate] = useState(false);
  const lateWork = allLate || late.work.length <= LATE_ROWS + 1 ? late.work : late.work.slice(0, LATE_ROWS);
  const hidden = late.work.length - lateWork.length;

  const monthEnd = `${year}-${String(month).padStart(2, '0')}-31`;
  const next = tasks
    .filter((task) => task.start > monthEnd && task.kind !== 'bloom')
    .sort((a, b) => a.start.localeCompare(b.start))[0];

  const ownRows = (list: OwnTask[]) =>
    list.map((task) => <OwnTaskRow key={task.id} {...{ plan, task, area, ticks, lang, t }} onOpen={props.onOwnTask} />);
  const workRow = (row: CalendarRow, kind: ActivityKind, isLate = false) => (
    <TaskRow
      key={row.task.id}
      {...{ id: row.task.id, canTick: kind !== 'bloom', title: row.label, ticks, lang, t }}
      name={`${row.label}: ${activityNames[lang][kind]}`}
      hint={t('showInPlan')}
      onOpen={row.count ? () => props.onShow(row.task) : null}
      side={
        <>
          <span class="row-date">
            {isLate
              ? t('until', { date: formatDate(row.task.end, lang) })
              : formatRange(row.task.start, row.task.end, lang)}
          </span>
          {row.count > 1 && <span class="row-sub">{t('plants', { n: row.count })}</span>}
        </>
      }
    >
      {isLate && (
        <span class="row-sub">
          <i class={`dot act-${kind}`} />
          {activityNames[lang][kind]}
        </span>
      )}
      {row.places.length > 0 && <span class="row-sub">{row.places.join(', ')}</span>}
      {row.others > 0 && <span class="row-sub">{t('others', { n: row.others })}</span>}
    </TaskRow>
  );
  const heading = (kind: WorkKind) => (
    <h3>
      <span class={`badge act-${kind}`}>
        <ActivityIcon kind={kind} />
      </span>
      {activityNames[lang][kind]}
    </h3>
  );

  const hasWork =
    own.length + late.own.length + late.work.length > 0 || sections.some(({ kind }) => kind !== 'bloom');
  return (
    <div class="list flow">
      <div class="list-head">
        <h2 class="month-title">{formatMonth(year, month, lang)}</h2>
        {ticks.set && (
          <button type="button" class="add" aria-label={t('addTask')} onClick={props.onAdd}>
            <UiIcon name="plus" />
          </button>
        )}
      </div>
      <FrostNote {...{ plan, area, lang, t }} />
      {late.own.length + late.work.length > 0 && (
        <section class="activity">
          <h3>
            <span class="badge late">
              <UiIcon name="alert" />
            </span>
            {t('overdue')}
          </h3>
          <ul>
            {ownRows(late.own)}
            {lateWork.map((task) => workRow(calendarRow(plan, task, lang, area), task.kind, true))}
          </ul>
          {hidden > 0 && (
            <button type="button" class="text-button" onClick={() => setAllLate(true)}>
              {t('showMore', { n: hidden })}
            </button>
          )}
        </section>
      )}
      {own.length > 0 && (
        <section class="activity">
          {heading('own')}
          <ul>{ownRows(own)}</ul>
        </section>
      )}
      {!hasWork && (
        <div class="empty">
          <p>{t('nothingIn', { month: monthName(month, lang) })}</p>
          {next ? (
            <p class="muted">
              {t('nextUp', {
                what: activityNames[lang][next.kind],
                when: formatRange(next.start, next.end, lang),
              })}
            </p>
          ) : (
            !tasks.length && <p class="muted">{t('noTimes')}</p>
          )}
        </div>
      )}
      {sections.map(({ kind, rows }) => (
        <section key={kind} class="activity">
          {heading(kind)}
          <ul>{rows.map((row) => workRow(row, kind))}</ul>
        </section>
      ))}
    </div>
  );
}
