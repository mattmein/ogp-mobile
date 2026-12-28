import { hasFrostDates } from '../core/calendar';
import { plantLabel } from '../core/names';
import { troublesOf } from '../core/troubles';
import type { HarvestEntry, IsoDate, Lang, Plant, PlanModel, Task, TroubleEntry } from '../core/types';
import type { T } from '../i18n';
import { openFirst, plantFacts, troubleText } from './details';
import { Entries, totalsText } from './HarvestView';
import { UiIcon } from './icons';
import { PlantDates, plantSubtitle } from './InfoCard';
import type { HarvestRow } from './rows';
import { Sheet } from './Sheet';
import type { Ticks } from './tasks';

/** Everything the plan knows about one plant, over the whole screen. */
export function PlantPage(props: {
  plan: PlanModel;
  plant: Plant;
  /** Tasks of the shown year for the whole garden. */
  tasks: Task[];
  year: number;
  today: IsoDate;
  /** Its line in the harvest list: a tree alone, others with their kind in the same bed. */
  row: HarvestRow | undefined;
  ticks: Ticks;
  canEnter: boolean;
  lang: Lang;
  t: T;
  onHarvest: () => void;
  onEdit: (targetId: string, entry: HarvestEntry) => void;
  onAddTrouble: () => void;
  onTrouble: (entry: TroubleEntry) => void;
  onClose: () => void;
}) {
  const { plan, plant, tasks, year, today, row, lang, t } = props;
  const total = row ? totalsText(row, year, lang) : '';
  const hasDates = tasks.some((task) => !task.bedId && task.speciesKey === plant.speciesKey);
  const troubles = openFirst(troublesOf(plan.pestLogs, [plant.id]));
  return (
    <Sheet isPage title={plantLabel(plant, lang)} closeLabel={t('backToPlan')} onClose={props.onClose}>
      <p class="muted">{plantSubtitle(plan, plant, lang)}</p>
      <div class="cards">
        <section class="card">
          <h3>{t('dates', { year })}</h3>
          {hasDates ? (
            <PlantDates {...{ plant, tasks, ticks: props.ticks, lang, t }} />
          ) : (
            <p class="muted">{t(hasFrostDates(plan) ? 'noDates' : 'noFrost')}</p>
          )}
        </section>
        <section class="card">
          <h3>{t('harvest')}</h3>
          {total && <p>{t('yearTotal', { year, total })}</p>}
          {row && row.targetIds.length > 1 && (
            <p class="muted">{t(plant.bedId ? 'allOfBed' : 'allOutside', { n: row.targetIds.length })}</p>
          )}
          {row?.entries.length ? (
            <Entries row={row} canEnter={props.canEnter} lang={lang} onEdit={props.onEdit} />
          ) : (
            <p class="muted">{t('noHarvest')}</p>
          )}
          {props.canEnter && (
            <button type="button" class="button" onClick={props.onHarvest}>
              {t('addHarvest')}
            </button>
          )}
        </section>
        {(troubles.length > 0 || props.canEnter) && (
          <section class="card">
            <h3>{t('troubles')}</h3>
            {troubles.length > 0 ? (
              <ul class="entries">
                {troubles.map(({ entry }) => {
                  const { title, about } = troubleText(entry, lang, t);
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        class="entry"
                        onClick={() => props.onTrouble(entry)}
                      >
                        <strong class={entry.resolved ? 'muted' : ''}>{title}</strong>
                        {entry.photo && <UiIcon name="camera" size={20} />}
                        <span class="row-sub">{about}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p class="muted">{t('noTroubles')}</p>
            )}
            {props.canEnter && (
              <button type="button" class="button quiet" aria-label={t('addTrouble')} onClick={props.onAddTrouble}>
                {t('troubleShort')}
              </button>
            )}
          </section>
        )}
        {plantFacts(plan, plant.id, today, lang, t).map(({ title, facts, notes }) => (
          <section key={title} class="card">
            <h3>{t(title)}</h3>
            {facts.length > 0 && (
              <dl class="facts">
                {facts.map(({ label, value }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {notes && <p class="own-words">{notes}</p>}
          </section>
        ))}
      </div>
    </Sheet>
  );
}
