import { ACTIVITY_KINDS } from '../core/calendar';
import { bedLabel, plantLabel, speciesLabel, typeLabel } from '../core/names';
import type { Lang, Plant, PlanModel, Task } from '../core/types';
import { activityNames, formatRange, type T } from '../i18n';
import { UiIcon } from './icons';

/** When something has to be done for a plant in the year of these tasks. */
export function PlantDates({ plant, tasks, lang }: { plant: Plant; tasks: Task[]; lang: Lang }) {
  const own = tasks.filter((task) => !task.bedId && task.speciesKey === plant.speciesKey);
  if (!own.length) return null;
  return (
    <dl class="dates">
      {ACTIVITY_KINDS.flatMap((kind) => own.filter((task) => task.kind === kind)).map((task) => (
        <div key={task.id}>
          <dt>
            <i class={`act-${task.kind}`} />
            {activityNames[lang][task.kind]}
          </dt>
          <dd>{formatRange(task.start, task.end, lang)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Tomate · Hochbeet 1": what the name does not say yet; else at least the botanical name. */
export function plantSubtitle(plan: PlanModel, plant: Plant, lang: Lang): string {
  const species = speciesLabel(plant, lang);
  const bed = plan.bedById.get(plant.bedId ?? '');
  const parts = [plantLabel(plant, lang).startsWith(species) ? '' : species, bed ? bedLabel(bed, lang) : ''];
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
  bedIsOpen: boolean;
  canEnter: boolean;
  lang: Lang;
  t: T;
  onHarvest: () => void;
  onOpenBed: (bedId: string) => void;
  onDetails: () => void;
  onClose: () => void;
}) {
  const { plan, selectedId, tasks, year, harvested, bedIsOpen, lang, t } = props;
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
  const openable = bed ?? parent;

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
      {plant && <PlantDates plant={plant} tasks={tasks} lang={lang} />}
      {contents.length > 0 && <p>{contents.join(', ')}</p>}
      {harvested && <p>{t('harvest')} {t('yearTotal', { year, total: harvested })}</p>}
      <div class="actions">
        {openable && !bedIsOpen && (
          <button type="button" class="button quiet" onClick={() => props.onOpenBed(openable.id)}>
            {t('onlyThisBed')}
          </button>
        )}
        {props.canEnter && (
          <button type="button" class="button" onClick={props.onHarvest}>
            {t('addHarvest')}
          </button>
        )}
      </div>
    </section>
  );
}
