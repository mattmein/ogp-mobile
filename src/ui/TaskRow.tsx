import type { ComponentChildren } from 'preact';
import type { Area } from '../core/areas';
import { strictIsoDate } from '../core/plan';
import type { Lang, OwnTask, PlanModel } from '../core/types';
import { formatDate, type T } from '../i18n';
import { UiIcon } from './icons';
import { ownTaskAbout, type Ticks, tickText } from './tasks';

/** A line that can be ticked off. A tap beside the box leads to `onOpen`. */
export function TaskRow(props: {
  id: string;
  /** False: there is nothing to do, it is only to be seen. */
  canTick?: boolean;
  /** What is done when it is ticked, for somebody who hears the list. */
  name: string;
  title: string;
  ticks: Ticks;
  lang: Lang;
  t: T;
  hint?: string;
  onOpen: (() => void) | null;
  /** Before the title. */
  badge?: ComponentChildren;
  /** At the other end of the line. */
  side?: ComponentChildren;
  /** Below the title. */
  children?: ComponentChildren;
}) {
  const { id, ticks, t, onOpen } = props;
  const status = ticks.statusOf(id);
  const isDone = status === 'done';
  return (
    <li class={`task ${isDone || status === 'snoozed' ? status : ''}`}>
      {props.canTick !== false && (
        <button
          type="button"
          role="checkbox"
          class="tick"
          aria-checked={isDone}
          aria-label={t('tickOff', { name: props.name })}
          disabled={!ticks.set}
          onClick={() => ticks.set?.(id, !isDone)}
        >
          <span>{isDone && <UiIcon name="check" size={18} />}</span>
        </button>
      )}
      <button type="button" class="row" title={props.hint} disabled={!onOpen} onClick={() => onOpen?.()}>
        {props.badge}
        <span class="row-main">
          <span class="row-title">{props.title}</span>
          {props.children}
          {status === 'snoozed' && <span class="row-sub">{tickText(ticks.get(id) ?? null, props.lang, t)}</span>}
        </span>
        {props.side && <span class="row-side">{props.side}</span>}
      </button>
    </li>
  );
}

export function OwnTaskRow(props: {
  plan: PlanModel;
  task: OwnTask;
  /** What is shown anyway. */
  area: Area;
  ticks: Ticks;
  lang: Lang;
  t: T;
  onOpen: (task: OwnTask) => void;
}) {
  const { plan, task, area, ticks, lang, t } = props;
  const date = strictIsoDate(task.date);
  const about = ownTaskAbout(plan, task, lang, area);
  const title = task.title || t('ownTask');
  return (
    <TaskRow
      {...{ id: task.id, name: title, title, ticks, lang, t }}
      onOpen={() => props.onOpen(task)}
      side={date ? <span class="row-date">{formatDate(date, lang)}</span> : <span class="row-sub">{t('undated')}</span>}
    >
      {about && <span class="row-sub brief">{about}</span>}
    </TaskRow>
  );
}
