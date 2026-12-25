import { ACTIVITY_KINDS } from '../core/calendar';
import { bedLabel, plantLabel, speciesLabel, typeLabel } from '../core/names';
import type { Lang, PlanModel, Task } from '../core/types';
import { activityNames, formatRange, type T } from '../i18n';
import { UiIcon } from './icons';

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
  onClose: () => void;
}) {
  const { plan, selectedId, tasks, year, harvested, bedIsOpen, lang, t } = props;
  const plant = plan.plantById.get(selectedId);
  const bed = plan.bedById.get(selectedId);
  if (!plant && !bed) return null;

  const title = plant ? plantLabel(plant, lang) : bed ? bedLabel(bed, lang) : '';
  const parent = plant?.bedId ? plan.bedById.get(plant.bedId) : undefined;
  const species = plant ? speciesLabel(plant, lang) : '';
  const subtitle = plant
    ? [title.startsWith(species) ? '' : species, parent ? bedLabel(parent, lang) : t('noBed')]
        .filter(Boolean)
        .join(' · ')
    : bed
      ? [
          typeLabel(bed.objectType, lang) !== title ? typeLabel(bed.objectType, lang) : '',
          bed.plantIds.length === 1 ? t('onePlant') : t('plants', { n: bed.plantIds.length }),
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  const dates = plant
    ? ACTIVITY_KINDS.flatMap((kind) =>
        tasks
          .filter((task) => !task.bedId && task.kind === kind && task.speciesKey === plant.speciesKey)
          .map((task) => ({ kind, text: formatRange(task.start, task.end, lang), id: task.id })),
      )
    : [];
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
          <p class="muted">{subtitle}</p>
        </div>
        <button type="button" class="icon-button" aria-label={t('close')} onClick={props.onClose}>
          <UiIcon name="close" size={20} />
        </button>
      </header>
      {dates.length > 0 && (
        <dl class="dates">
          {dates.map((date) => (
            <div key={date.id}>
              <dt>
                <i class={`act-${date.kind}`} />
                {activityNames[lang][date.kind]}
              </dt>
              <dd>{date.text}</dd>
            </div>
          ))}
        </dl>
      )}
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
