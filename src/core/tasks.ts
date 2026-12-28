/** The gardener's own tasks, and what is done (desktop: models/task, services/task_status). */
import { tasksBetween } from './calendar';
import { addDays } from './dates';
import { jObject, type JNode, type JObject } from './lossless';
import { isDict } from './plan';
import {
  asRecord,
  type Book,
  changeFields,
  childObject,
  compare,
  ensureObject,
  type Fields,
  PlanWriteError,
  str,
} from './records';
import type { IsoDate, OwnTask, OwnTaskOp, PlanModel, Task, Tick, TickOp } from './types';

const TASKS = 'manual_tasks';
const STATES = 'task_states';
/** What is done, a second time: the desktop writes it for older versions of itself. */
const DONE = 'task_completions';

// -- the gardener's own tasks ----------------------------------------------------------

/** Desktop: ManualTask.from_dict. */
const readTask = (raw: Record<string, unknown>): OwnTask => ({
  id: str(raw.id),
  date: str(raw.date),
  title: str(raw.title),
  notes: str(raw.notes),
  bedId: str(raw.bed_id) || null,
});

const taskFields = (task: OwnTask): Fields => ({
  date: task.date,
  title: task.title,
  notes: task.notes || undefined,
  bed_id: task.bedId ?? undefined,
});

/** By date; those without one last. */
export const ownTasksOf = (plan: PlanModel, bedId: string | null = null): OwnTask[] =>
  Object.entries(plan.manualTasks)
    .flatMap(([id, raw]) => (isDict(raw) ? [{ ...readTask(raw), id }] : []))
    .filter((task) => !bedId || task.bedId === bedId)
    .sort((a, b) => Number(!a.date) - Number(!b.date) || compare(a.date, b.date));

/** Desktop: AddManualTaskCommand, EditManualTaskCommand, DeleteManualTaskCommand. */
export const ownTaskBook: Book<OwnTaskOp> = {
  read: readTask,
  fields: taskFields,
  find(root, _, id) {
    const tasks = childObject(root, TASKS);
    return tasks && childObject(tasks, id);
  },
  add(root, { entry }) {
    ensureObject(root, TASKS).set(entry.id, jObject({ id: entry.id, ...taskFields(entry) }));
  },
  edit(_, record, { entry }) {
    changeFields(record, taskFields(readTask(asRecord(record))), taskFields(entry));
  },
  remove: (root, id) => dropFrom(root, TASKS, id),
  ids: (root) => [...(childObject(root, TASKS)?.keys() ?? [])],
  adopt(root, other, known) {
    for (const [id, task] of childObject(other, TASKS) ?? []) {
      if (known.has(id)) continue;
      known.add(id);
      ensureObject(root, TASKS).set(id, task);
    }
  },
};

/** The desktop leaves out what is empty. */
function dropFrom(root: JObject, key: string, id: string): void {
  const all = childObject(root, key);
  all?.delete(id);
  if (all && !all.size) root.delete(key);
}

// -- done or not -----------------------------------------------------------------------

/** An own task and what is known about it have the same id in the plan, but not here. */
export const tickId = (taskId: string): string => `state:${taskId}`;

const readTick = (taskId: string, raw: Record<string, unknown>): Tick => ({
  id: tickId(taskId),
  status: raw.status === 'done' || raw.status === 'dismissed' ? raw.status : 'open',
  doneDate: str(raw.done_date) || null,
  snoozeUntil: str(raw.snooze_until) || null,
});

const tickFields = (tick: Tick): Fields => ({
  status: tick.status,
  done_date: tick.doneDate ?? undefined,
  snooze_until: tick.snoozeUntil ?? undefined,
});

/** Desktop: ProjectManager.load reads an old list of what is done as states. */
export function ticksOf(plan: PlanModel): Map<string, Tick> {
  const ticks = new Map<string, Tick>();
  for (const [taskId, raw] of Object.entries(plan.taskStates)) {
    if (isDict(raw)) ticks.set(taskId, readTick(taskId, raw));
  }
  for (const taskId of plan.taskCompletions) {
    if (!ticks.has(taskId)) ticks.set(taskId, readTick(taskId, { status: 'done' }));
  }
  return ticks;
}

function doneList(root: JObject): JNode[] {
  const list = root.get(DONE) ?? [];
  if (Array.isArray(list)) return list;
  throw new PlanWriteError('bad-records');
}

function setDone(root: JObject, taskId: string, isDone: boolean): void {
  const list = doneList(root);
  if (list.includes(taskId) === isDone) return;
  const next = isDone ? [...list, taskId].sort() : list.filter((id) => id !== taskId);
  if (next.length) root.set(DONE, next);
  else root.delete(DONE);
}

/** Desktop: SetTaskStatusCommand. "Open" is not written down: the entry goes. */
export const tickBook: Book<TickOp> = {
  read: (raw) => readTick('', raw),
  fields: tickFields,
  find(root, taskId) {
    const states = childObject(root, STATES);
    const known = states && childObject(states, taskId);
    return known ?? (doneList(root).includes(taskId) ? jObject({ status: 'done' }) : undefined);
  },
  add(root, { targetId, entry }) {
    ensureObject(root, STATES).set(targetId, jObject(tickFields(entry)));
    setDone(root, targetId, entry.status === 'done');
  },
  edit() {
    throw new Error('a tick is set anew');
  },
  remove(root, taskId) {
    dropFrom(root, STATES, taskId);
    setDone(root, taskId, false);
  },
  ids: (root) => [...(childObject(root, STATES)?.keys() ?? []), ...doneList(root)],
  adopt(root, other, known) {
    for (const [taskId, state] of childObject(other, STATES) ?? []) {
      if (known.has(taskId)) continue;
      known.add(taskId);
      ensureObject(root, STATES).set(taskId, state);
      if (doneList(other).includes(taskId)) setDone(root, taskId, true);
    }
  },
};

export type TaskStatus = 'open' | 'done' | 'snoozed' | 'dismissed';

/** Desktop: effective_status, which calls what has been done for more than a week "archived". */
export function statusOf(tick: Tick | undefined, today: IsoDate): TaskStatus {
  if (!tick) return 'open';
  if (tick.snoozeUntil && isDay(tick.snoozeUntil) && tick.snoozeUntil > today) return 'snoozed';
  return tick.status;
}
const isDay = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day);

/** Desktop: _URGENCY_LOOKBEHIND_DAYS. Work that belongs to a season is forgotten after that. */
const LATE_DAYS = 14;

/** Work from the calendar whose time ran out within the last two weeks, done or not. */
export function lateTasks(plan: PlanModel, today: IsoDate, bedId: string | null = null): Task[] {
  // The desktop drops the calendar of a species when its last plant is gone.
  const isThere = (task: Task) =>
    task.source === 'succession' ||
    plan.plants.some(
      (plant) =>
        plant.speciesKey === task.speciesKey &&
        plant.calendar &&
        (!bedId || plant.bedId === bedId) &&
        (!plant.removed || today < plant.removed),
    );
  return tasksBetween(plan, addDays(today, -LATE_DAYS), addDays(today, -1), bedId).filter(
    (task) => task.end < today && isThere(task),
  );
}
