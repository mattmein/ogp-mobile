import { ACTIVITY_KINDS, tasksInMonth } from '../core/calendar';
import type { Lang, Task } from '../core/types';
import { activityNames, monthName, type T } from '../i18n';
import { UiIcon } from './icons';

/** The year at a glance: twelve months, each with the colours of what is to do. */
export function MonthStrip(props: {
  year: number;
  month: number;
  thisMonth: { year: number; month: number };
  tasks: Task[];
  lang: Lang;
  t: T;
  onChange: (year: number, month: number) => void;
}) {
  const { year, month, tasks, lang, t, onChange, thisMonth } = props;
  return (
    <div class="months">
      <div class="year">
        <button type="button" class="icon-button" aria-label={t('prevYear')} onClick={() => onChange(year - 1, month)}>
          <UiIcon name="back" size={18} />
        </button>
        <span class="year-number">{year}</span>
        <button type="button" class="icon-button" aria-label={t('nextYear')} onClick={() => onChange(year + 1, month)}>
          <UiIcon name="next" size={18} />
        </button>
      </div>
      <div class="month-row" role="group" aria-label={String(year)}>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
          const inMonth = tasksInMonth(tasks, year, m);
          const kinds = ACTIVITY_KINDS.filter((kind) => inMonth.some((task) => task.kind === kind));
          const isNow = thisMonth.year === year && thisMonth.month === m;
          const names = kinds.map((kind) => activityNames[lang][kind]).join(', ');
          return (
            <button
              key={m}
              type="button"
              class={`month${isNow ? ' now' : ''}`}
              aria-pressed={m === month}
              aria-label={`${monthName(m, lang)} ${year}${names ? `: ${names}` : ''}`}
              onClick={() => onChange(year, m)}
            >
              <span class="month-name wide">{monthName(m, lang, 'short').replace('.', '')}</span>
              <span class="month-name tight">{monthName(m, lang, 'narrow')}</span>
              <span class="ticks">
                {kinds.map((kind) => (
                  <i key={kind} class={`act-${kind}`} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
