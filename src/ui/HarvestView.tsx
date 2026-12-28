import { useMemo, useState } from 'preact/hooks';
import { type Area, ORCHARD } from '../core/areas';
import { formatQuantity, unitLabel } from '../core/harvest';
import type { HarvestEntry, IsoDate, Lang, PlanModel } from '../core/types';
import { formatDate, type T } from '../i18n';
import { UiIcon } from './icons';
import { harvestGroups, type HarvestRow, totalsOfYear } from './rows';

export function totalsText(row: Pick<HarvestRow, 'entries'>, year: number, lang: Lang): string {
  return totalsOfYear(row.entries, year)
    .map(({ unit, total }) => `${formatQuantity(total, lang)} ${unitLabel(unit, lang)}`)
    .join(', ');
}

/** The single harvests; a tap changes one. */
export function Entries(props: {
  row: Pick<HarvestRow, 'entries'>;
  canEnter: boolean;
  lang: Lang;
  onEdit: (targetId: string, entry: HarvestEntry) => void;
}) {
  const { row, lang } = props;
  return (
    <ul class="entries">
      {row.entries.map(({ targetId, entry }) => (
        <li key={entry.id}>
          <button
            type="button"
            class="entry"
            disabled={!props.canEnter || !entry.id}
            onClick={() => props.onEdit(targetId, entry)}
          >
            <span>{entry.date ? formatDate(entry.date, lang, true) : '?'}</span>
            <strong>
              {formatQuantity(entry.quantity, lang)} {unitLabel(entry.unit, lang)}
            </strong>
            {(entry.quality || entry.notes) && (
              <span class="row-sub">{[entry.quality, entry.notes].filter(Boolean).join(' · ')}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function HarvestView(props: {
  plan: PlanModel;
  area: Area;
  year: number;
  today: IsoDate;
  canEnter: boolean;
  lang: Lang;
  t: T;
  onAdd: (row: HarvestRow, place: string) => void;
  onEdit: (row: HarvestRow, place: string, targetId: string, entry: HarvestEntry) => void;
}) {
  const { plan, area, year, today, lang, t, onAdd, onEdit } = props;
  const groups = useMemo(() => harvestGroups(plan, lang, area, today), [plan, lang, area, today]);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const hidden = groups
    .flatMap((group) => group.rows)
    .filter((row) => !row.edible && !row.entries.length).length;

  return (
    <div class="list board">
      {groups.map((group) => {
        const rows = group.rows.filter((row) => all || row.edible || row.entries.length);
        const title = group.gone
          ? t('removedPlant')
          : (group.title ?? t(group.area === ORCHARD ? 'orchard' : 'noBed'));
        const place = group.gone ? title : (group.title ?? '');
        if (!rows.length) return null;
        return (
          <section key={group.gone ? 'gone' : (group.area ?? 'loose')} class="activity">
            {!area && <h3>{title}</h3>}
            <ul>
              {rows.map((row) => {
                const label = row.isBed ? t('wholeBed') : row.label;
                const isOpen = open === row.key;
                const total = totalsText(row, year, lang);
                const count = row.targetIds.length > 1 ? t('plants', { n: row.targetIds.length }) : '';
                const about = [row.varieties, total ? t('yearTotal', { year, total }) : count];
                return (
                  <li key={row.key}>
                    <div class="row split">
                      <button
                        type="button"
                        class="row-open"
                        aria-expanded={isOpen}
                        disabled={!row.entries.length}
                        onClick={() => setOpen(isOpen ? null : row.key)}
                      >
                        <span class="row-main">
                          <span class="row-title">
                            {label}
                            {row.inSeason && <span class="pill act-harvest">{t('inSeason')}</span>}
                          </span>
                          <span class="row-sub">{about.filter(Boolean).join(' · ')}</span>
                        </span>
                        {row.entries.length > 0 && (
                          <span class="row-sub count">
                            {row.entries.length === 1
                              ? t('oneEntry')
                              : t('entries', { n: row.entries.length })}
                          </span>
                        )}
                      </button>
                      {!group.gone && props.canEnter && (
                        <button
                          type="button"
                          class="add"
                          aria-label={`${t('addHarvest')}: ${label}`}
                          onClick={() => onAdd(row, place)}
                        >
                          <UiIcon name="plus" />
                        </button>
                      )}
                    </div>
                    {isOpen && (
                      <Entries
                        row={row}
                        canEnter={props.canEnter}
                        lang={lang}
                        onEdit={(targetId, entry) => onEdit(row, place, targetId, entry)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {!groups.some((group) => group.rows.length) && <p class="empty">{t('noPlantsHere')}</p>}
      {hidden > 0 && !all && (
        <button type="button" class="text-button" onClick={() => setAll(true)}>
          {t('morePlants', { n: hidden })}
        </button>
      )}
    </div>
  );
}
