import { formatQuantity, unitLabel } from '../core/harvest';
import type { HarvestEntry, HarvestOp, Lang } from '../core/types';
import { formatDate, type T } from '../i18n';
import { Sheet } from './Sheet';

export interface Conflict {
  op: HarvestOp;
  current: HarvestEntry | null;
}

/** The two cases the app never decides on its own. */
export function AttentionSheet(props: {
  conflicts: Conflict[];
  missing: Extract<HarvestOp, { type: 'add' }>[];
  nameOf: (targetId: string) => string;
  lang: Lang;
  t: T;
  onTakeMine: (op: HarvestOp) => void;
  onKeepTheirs: (op: HarvestOp) => void;
  onRestore: (entryId: string) => void;
  onLetGo: (entryId: string) => void;
  onClose: () => void;
}) {
  const { conflicts, missing, nameOf, lang, t } = props;
  const amount = (entry: HarvestEntry | null) =>
    entry
      ? `${formatQuantity(entry.quantity, lang)} ${unitLabel(entry.unit, lang)}, ${formatDate(entry.date, lang, true)}`
      : t('deleted');
  return (
    <Sheet title={t('needsAttention')} closeLabel={t('close')} onClose={props.onClose}>
      <div class="attention">
        {conflicts.length > 0 && (
          <section>
            <h3>{t('conflictTitle')}</h3>
            <p class="muted">{t('conflictText')}</p>
            <ul>
              {conflicts.map(({ op, current }) => (
                <li key={op.opId}>
                  <strong>{nameOf(op.targetId)}</strong>
                  <div class="versus">
                    <span class="muted">{t('mine')}</span>
                    <span>{amount(op.type === 'delete' ? null : op.entry)}</span>
                    <span class="muted">{t('theirs')}</span>
                    <span>{amount(current)}</span>
                  </div>
                  <div class="actions">
                    <button type="button" class="button quiet" onClick={() => props.onKeepTheirs(op)}>
                      {t('keepTheirs')}
                    </button>
                    <button type="button" class="button" onClick={() => props.onTakeMine(op)}>
                      {t('takeMine')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {missing.length > 0 && (
          <section>
            <h3>{t('missingTitle')}</h3>
            <p class="muted">{t('missingText')}</p>
            <ul>
              {missing.map((op) => (
                <li key={op.entry.id}>
                  <span>
                    <strong>{nameOf(op.targetId) || op.speciesName}</strong>: {amount(op.entry)}
                  </span>
                  <div class="actions">
                    <button type="button" class="button quiet" onClick={() => props.onLetGo(op.entry.id)}>
                      {t('letGo')}
                    </button>
                    <button type="button" class="button" onClick={() => props.onRestore(op.entry.id)}>
                      {t('restore')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}
