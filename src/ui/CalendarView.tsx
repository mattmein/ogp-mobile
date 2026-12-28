import { useMemo, useState } from 'preact/hooks';
import { hasFrostDates, plantsWithoutCalendar, tasksInMonth } from '../core/calendar';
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

/** Which plants have no dates, and why. */
export function CalendarNotes(props: { plan: PlanModel; bedId: string | null; lang: Lang; t: T }) {
  const { plan, bedId, lang, t } = props;
  const undated = useMemo(() => {
    const frostOf = { last_frost: plan.lastFrost, first_frost: plan.firstFrost };
    const labels = [
      ...plantsWithoutCalendar(plan, bedId),
      // Counted from a frost date the plan does not have.
      ...plan.plants.filter(
        (p) => (!bedId || p.bedId === bedId) && p.calendar && !frostOf[p.calendar.anchor],
      ),
    ].map((plant) => speciesLabel(plant, lang));
    return [...new Set(labels)].filter(Boolean).sort((a, b) => a.localeCompare(b, lang));
  }, [plan, bedId, lang]);
  if (!hasFrostDates(plan)) return <p class="note">{t('noFrost')}</p>;
  if (!undated.length) return null;
  return <p class="note quiet">{t('noCalendar', { names: undated.join(', ') })}</p>;
}

/** The work of one month as a list, to be ticked off. */
export function CalendarView(props: {
  plan: PlanModel;
  /** Tasks of all years to choose from, already narrowed to the bed. */
  tasks: Task[];
  shown: Month;
  today: IsoDate;
  bedId: string | null;
  ticks: Ticks;
  lang: Lang;
  t: T;
  onShowSpecies: (speciesKey: string) => void;
  onAdd: () => void;
  onOwnTask: (task: OwnTask) => void;
}) {
  const { plan, tasks, shown, today, bedId, ticks, lang, t, onShowSpecies } = props;
  const { year, month } = shown;
  const { late, own, work } = useMemo(
    () => monthTasks(plan, tasksInMonth(tasks, year, month), { year, month }, today, bedId, ticks),
    [plan, tasks, year, month, today, bedId, ticks],
  );
  const sections = useMemo(() => calendarSections(plan, work, lang, bedId), [plan, work, bedId, lang]);
  const [allLate, setAllLate] = useState(false);
  const lateWork = allLate || late.work.length <= LATE_ROWS + 1 ? late.work : late.work.slice(0, LATE_ROWS);
  const hidden = late.work.length - lateWork.length;

  const monthEnd = `${year}-${String(month).padStart(2, '0')}-31`;
  const next = tasks
    .filter((task) => task.start > monthEnd)
    .sort((a, b) => a.start.localeCompare(b.start))[0];

  const ownRows = (list: OwnTask[]) =>
    list.map((task) => <OwnTaskRow key={task.id} {...{ plan, task, bedId, ticks, lang, t }} onOpen={props.onOwnTask} />);
  const workRow = (row: CalendarRow, kind: ActivityKind, isLate = false) => (
    <TaskRow
      key={row.id}
      {...{ id: row.id, title: row.label, ticks, lang, t }}
      name={`${row.label}: ${activityNames[lang][kind]}`}
      hint={t('showInPlan')}
      onOpen={row.count ? () => onShowSpecies(row.speciesKey) : null}
      side={
        <>
          <span class="row-date">
            {isLate ? t('until', { date: formatDate(row.end, lang) }) : formatRange(row.start, row.end, lang)}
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

  const isEmpty = !sections.length && !own.length && !late.own.length && !late.work.length;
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
      {!hasFrostDates(plan) && <CalendarNotes {...{ plan, bedId, lang, t }} />}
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
            {lateWork.map((task) => workRow(calendarRow(plan, task, lang, bedId), task.kind, true))}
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
      {sections.map(({ kind, rows }) => (
        <section key={kind} class="activity">
          {heading(kind)}
          <ul>{rows.map((row) => workRow(row, kind))}</ul>
        </section>
      ))}
      {isEmpty && hasFrostDates(plan) && (
        <div class="empty">
          <p>{t('nothingIn', { month: monthName(month, lang) })}</p>
          {next && (
            <p class="muted">
              {t('nextUp', {
                what: activityNames[lang][next.kind],
                when: formatRange(next.start, next.end, lang),
              })}
            </p>
          )}
        </div>
      )}
      {hasFrostDates(plan) && <CalendarNotes {...{ plan, bedId, lang, t }} />}
    </div>
  );
}
