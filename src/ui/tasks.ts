/** What the lists of tasks show, computed without any UI. */
import type { Area } from '../core/areas';
import { speciesLabel, targetLabel } from '../core/names';
import { strictIsoDate } from '../core/plan';
import { daysOf, fromToken } from '../core/seasons';
import { lateTasks, ownTasksOf, statusOf, type TaskStatus, ticksOf } from '../core/tasks';
import type { ActivityKind, IsoDate, Lang, OwnTask, PlanModel, Task, Tick } from '../core/types';
import { activityNames, formatDate, formatRange, type T } from '../i18n';
import type { Month } from './timeline';

/** What is done and what is not, and how to say so. */
export interface Ticks {
  statusOf: (taskId: string) => TaskStatus;
  get: (taskId: string) => Tick | undefined;
  /** Null for somebody who may not change the plan. */
  set: ((taskId: string, isDone: boolean) => void) | null;
}

export function readTicks(plan: PlanModel, today: IsoDate): Omit<Ticks, 'set'> {
  const ticks = ticksOf(plan);
  const get = (taskId: string) => ticks.get(taskId);
  return { get, statusOf: (taskId) => statusOf(get(taskId), today) };
}

export interface MonthTasks {
  /** Only in the current month: what should have been done before today. */
  late: { own: OwnTask[]; work: Task[] };
  own: OwnTask[];
  /** The work of the month that is not among the late. */
  work: Task[];
}

const monthOf = (day: string): string => day.slice(0, 7);

/** `work` is what the calendar has for this month. */
export function monthTasks(
  plan: PlanModel,
  work: Task[],
  { year, month }: Month,
  today: IsoDate,
  area: Area,
  ticks: Omit<Ticks, 'set'>,
): MonthTasks {
  const shown = `${year}-${String(month).padStart(2, '0')}`;
  const isNow = shown === monthOf(today);
  const isShown = ({ id }: { id: string }) => ticks.statusOf(id) !== 'dismissed';
  /** What has been ticked off today stays where it was: a slip of the finger can be put right. */
  const isWaiting = ({ id }: { id: string }) =>
    ticks.statusOf(id) === 'open' || (ticks.statusOf(id) === 'done' && ticks.get(id)?.doneDate === today);
  const own = ownTasksOf(plan, area).filter(isShown);
  const late = isNow
    ? {
        own: own.filter((task) => strictIsoDate(task.date) && task.date < today && isWaiting(task)),
        work: lateTasks(plan, today, area)
          .filter(isWaiting)
          .sort((a, b) => a.end.localeCompare(b.end)),
      }
    : { own: [], work: [] };
  const lateIds = new Set([...late.own, ...late.work].map(({ id }) => id));
  /** One without a date stands in the month of today until it is done. */
  const placeOf = (task: OwnTask): string => {
    if (strictIsoDate(task.date)) return monthOf(task.date);
    return monthOf(ticks.statusOf(task.id) === 'done' ? (ticks.get(task.id)?.doneDate ?? '') : today);
  };
  return {
    late,
    own: own.filter((task) => placeOf(task) === shown && !lateIds.has(task.id)),
    work: work.filter((task) => isShown(task) && !lateIds.has(task.id)),
  };
}

/** "Hochbeet 1 · Zeile 1": what an own task has beside its title. */
export const ownTaskAbout = (plan: PlanModel, task: OwnTask, lang: Lang, area: Area): string =>
  [task.bedId && task.bedId !== area ? targetLabel(plan, task.bedId, lang) : '', task.notes]
    .filter(Boolean)
    .join(' · ');

/** "Tomate: Auspflanzen"; an own task has its title. Empty when the plan does not know it. */
export function taskName(plan: PlanModel, taskId: string, lang: Lang): string {
  const own = ownTasksOf(plan).find((task) => task.id === taskId);
  if (own) return own.title;
  const named = (name: string, kind: string) =>
    [name, activityNames[lang][kind as ActivityKind]].filter(Boolean).join(': ');
  for (const { bedId, id, commonName } of plan.succession) {
    if (taskId === `succession:sow:${bedId}:${id}`) return named(commonName, 'succession_sow');
    if (taskId === `succession:clear:${bedId}:${id}`) return named(commonName, 'succession_clear');
  }
  const [, key, kind = '', token, year] = /^(.*):([^:@]+)(?:@(\d{4}-\d{4}))?:(\d+)$/.exec(taskId) ?? [];
  const plant = plan.plants.find((p) => p.speciesKey === key);
  if (!plant) return '';
  const name = named(speciesLabel(plant, lang), kind);
  if (!token) return name;
  // A fig is picked twice a year.
  const { start, end } = daysOf(fromToken(token), Number(year));
  return start && end ? `${name}, ${formatRange(start, end, lang)}` : name;
}

/** "erledigt am 10. Juli 2027" */
export function tickText(tick: Tick | null, lang: Lang, t: T): string {
  const day = (value: string | null) => {
    const date = strictIsoDate(value);
    return date && formatDate(date, lang, true);
  };
  if (!tick) return t('isOpen');
  if (tick.status === 'dismissed') return t('dismissed');
  if (tick.status === 'done') {
    const date = day(tick.doneDate);
    return date ? t('doneOn', { date }) : t('resolved');
  }
  const until = day(tick.snoozeUntil);
  return until ? t('snoozedUntil', { date: until }) : t('isOpen');
}
