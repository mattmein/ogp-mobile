import { useMemo } from 'preact/hooks';
import { hasFrostDates, plantsWithoutCalendar, tasksInMonth } from '../core/calendar';
import { speciesLabel } from '../core/names';
import type { Lang, PlanModel, Task } from '../core/types';
import { activityNames, formatMonth, formatRange, monthName, type T } from '../i18n';
import { ActivityIcon } from './icons';
import { calendarSections } from './rows';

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

/** The work of one month as a list. */
export function CalendarView(props: {
  plan: PlanModel;
  /** Tasks of all years to choose from, already narrowed to the bed. */
  tasks: Task[];
  year: number;
  month: number;
  bedId: string | null;
  lang: Lang;
  t: T;
  onShowSpecies: (speciesKey: string) => void;
}) {
  const { plan, tasks, year, month, bedId, lang, t, onShowSpecies } = props;
  const sections = useMemo(
    () => calendarSections(plan, tasksInMonth(tasks, year, month), lang, bedId),
    [plan, tasks, year, month, bedId, lang],
  );
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-31`;
  const next = tasks
    .filter((task) => task.start > monthEnd)
    .sort((a, b) => a.start.localeCompare(b.start))[0];

  return (
    <div class="list">
      <h2 class="month-title">{formatMonth(year, month, lang)}</h2>
      {!hasFrostDates(plan) && <CalendarNotes {...{ plan, bedId, lang, t }} />}
      {sections.map(({ kind, rows }) => (
        <section key={kind} class="activity">
          <h3>
            <span class={`badge act-${kind}`}>
              <ActivityIcon kind={kind} />
            </span>
            {activityNames[lang][kind]}
          </h3>
          <ul>
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  class="row"
                  title={t('showInPlan')}
                  disabled={!row.count}
                  onClick={() => onShowSpecies(row.speciesKey)}
                >
                  <span class="row-main">
                    <span class="row-title">{row.label}</span>
                    {row.places.length > 0 && <span class="row-sub">{row.places.join(', ')}</span>}
                  </span>
                  <span class="row-side">
                    <span class="row-date">{formatRange(row.start, row.end, lang)}</span>
                    {row.count > 1 && (
                      <span class="row-sub">{t('plants', { n: row.count })}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!sections.length && hasFrostDates(plan) && (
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
