import { type Area, ORCHARD } from '../core/areas';
import { concerns } from '../core/calendar';
import { bedLabel, plantLabel, speciesLabel, typeLabel } from '../core/names';
import type { Lang, OwnTask, Plant, PlanModel, Task } from '../core/types';
import { activityNames, formatRange, type T } from '../i18n';
import { troubleText } from './details';
import { UiIcon } from './icons';
import type { TroubleRow } from './journal';
import { OwnTaskRow } from './TaskRow';
import type { Ticks } from './tasks';

/** What the year brings for a plant, one after the other, and what is done. */
export function PlantDates(props: { plant: Plant; tasks: Task[]; ticks: Ticks; lang: Lang; t: T }) {
  const { plant, tasks, ticks, lang, t } = props;
  const own = tasks
    .filter((task) => concerns(task, plant))
    .sort((a, b) => a.start.localeCompare(b.start));
  if (!own.length) return null;
  return (
    <dl class="dates">
      {own.map((task) => {
        const isDone = ticks.statusOf(task.id) === 'done';
        return (
          <div key={task.id} class={isDone ? 'done' : ''}>
            <dt>
              <i class={`act-${task.kind}`} />
              {activityNames[lang][task.kind]}
              {isDone && (
                <span role="img" aria-label={t('resolved')}>
                  <UiIcon name="check" size={16} />
                </span>
              )}
            </dt>
            <dd>{formatRange(task.start, task.end, lang)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** "Tomate · Roma · Hochbeet 1": what the name does not say yet; else at least the botanical name. */
export function plantSubtitle(plan: PlanModel, plant: Plant, lang: Lang): string {
  const label = plantLabel(plant, lang);
  const species = speciesLabel(plant, lang);
  const bed = plan.bedById.get(plant.bedId ?? '');
  const parts = [
    label.startsWith(species) ? '' : species,
    label.includes(plant.variety) ? '' : plant.variety,
    bed ? bedLabel(bed, lang) : '',
  ];
  return parts.filter(Boolean).join(' · ') || plant.scientificName;
}

/** What was tapped in the plan: a plant with its dates, or a bed with its plants. */
export function InfoCard(props: {
  plan: PlanModel;
  selectedId: string;
  /** Tasks of the shown year for the whole garden. */
  tasks: Task[];
  year: number;
  /** This year's harvest of the selection, ready to print. */
  harvested: string;
  /** What is shown at the moment. */
  area: Area;
  /** Pests and diseases that are still going on. */
  troubles: TroubleRow[];
  /** For a bed: the gardener's own tasks there that are not done. */
  ownTasks: OwnTask[];
  ticks: Ticks;
  canEnter: boolean;
  lang: Lang;
  t: T;
  onHarvest: () => void;
  onAddTrouble: () => void;
  onAddNote: () => void;
  /** Null where the desktop knows no tasks. */
  onAddTask: (() => void) | null;
  onOwnTask: (task: OwnTask) => void;
  onTrouble: (row: TroubleRow) => void;
  onOpenArea: (area: string) => void;
  onDetails: () => void;
  onClose: () => void;
}) {
  const { plan, selectedId, tasks, year, harvested, area, lang, t } = props;
  const plant = plan.plantById.get(selectedId);
  const bed = plan.bedById.get(selectedId);
  if (!plant && !bed) return null;

  const title = plant ? plantLabel(plant, lang) : bed ? bedLabel(bed, lang) : '';
  const parent = plant?.bedId ? plan.bedById.get(plant.bedId) : undefined;
  const subtitle = plant
    ? plantSubtitle(plan, plant, lang)
    : bed
      ? [
          typeLabel(bed.objectType, lang) !== title ? typeLabel(bed.objectType, lang) : '',
          bed.plantIds.length === 1 ? t('onePlant') : t('plants', { n: bed.plantIds.length }),
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  const contents = bed
    ? [
        ...new Set(
          bed.plantIds.flatMap((id) => {
            const child = plan.plantById.get(id);
            return child ? [plantLabel(child, lang)] : [];
          }),
        ),
      ].sort((a, b) => a.localeCompare(b, lang))
    : [];
  const openable = bed?.id ?? parent?.id ?? (plant?.inOrchard ? ORCHARD : null);

  return (
    <section class="info" aria-label={title}>
      <header>
        <div>
          <h3>{title}</h3>
          {subtitle && <p class="muted">{subtitle}</p>}
        </div>
        {plant && (
          <button type="button" class="more" onClick={props.onDetails}>
            {t('details')}
            <UiIcon name="next" size={16} />
          </button>
        )}
        <button type="button" class="icon-button" aria-label={t('close')} onClick={props.onClose}>
          <UiIcon name="close" size={20} />
        </button>
      </header>
      {plant && <PlantDates {...{ plant, tasks, ticks: props.ticks, lang, t }} />}
      {contents.length > 0 && <p>{contents.join(', ')}</p>}
      {harvested && <p>{t('harvest')} {t('yearTotal', { year, total: harvested })}</p>}
      {props.troubles.map((row) => {
        const { title: name, about } = troubleText(row.entry, lang, t);
        return (
          <button key={row.entry.id} type="button" class="alarm" onClick={() => props.onTrouble(row)}>
            <UiIcon name="trouble" size={20} />
            <span class="row-main">
              <strong>{name}</strong>
              <span class="row-sub">{[row.targetId === selectedId ? '' : row.place, about].filter(Boolean).join(' · ')}</span>
            </span>
          </button>
        );
      })}
      {props.ownTasks.length > 0 && (
        <ul class="own-tasks">
          {props.ownTasks.map((task) => (
            <OwnTaskRow
              key={task.id}
              {...{ plan, task, area: selectedId, ticks: props.ticks, lang, t }}
              onOpen={props.onOwnTask}
            />
          ))}
        </ul>
      )}
      {openable && !area && (
        <button type="button" class="text-button" onClick={() => props.onOpenArea(openable)}>
          {openable === ORCHARD ? t('onlyArea', { name: t('orchard') }) : t('onlyThisBed')}
        </button>
      )}
      {props.canEnter && (
        <div class="enter">
          <button type="button" aria-label={t('addHarvest')} onClick={props.onHarvest}>
            <UiIcon name="harvest" />
            {t('harvest')}
          </button>
          <button type="button" aria-label={t('addTrouble')} onClick={props.onAddTrouble}>
            <UiIcon name="trouble" />
            {t('troubleShort')}
          </button>
          <button type="button" aria-label={t('addNote')} onClick={props.onAddNote}>
            <UiIcon name="note" />
            {t('notes')}
          </button>
          {props.onAddTask && (
            <button type="button" aria-label={t('addTask')} onClick={props.onAddTask}>
              <UiIcon name="task" />
              {t('ownTask')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
