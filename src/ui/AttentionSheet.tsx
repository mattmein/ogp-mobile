import { formatQuantity, unitLabel } from '../core/harvest';
import type { HarvestEntry, Lang } from '../core/types';
import { formatDate, type T } from '../i18n';
import type { Undone } from '../store/ledger';
import type { Conflict, Snapshot } from '../store/session';
import { Sheet } from './Sheet';

/** The cases the app never decides on its own. */
export function AttentionSheet(props: {
  snapshot: Snapshot;
  nameOf: (targetId: string) => string;
  lang: Lang;
  t: T;
  onResolve: (conflict: Conflict, choice: 'mine' | 'theirs') => void;
  onSettle: (undone: Undone, again: boolean) => void;
  onUnderstood: () => void;
  onClose: () => void;
}) {
  const { snapshot, nameOf, lang, t, onResolve, onSettle } = props;
  const { conflicts, undone, stored } = snapshot;
  const describe = (entry: HarvestEntry | null) =>
    entry
      ? [
          `${formatQuantity(entry.quantity, lang)} ${unitLabel(entry.unit, lang)}`,
          entry.date && formatDate(entry.date, lang, true),
          entry.quality,
          entry.notes,
        ]
          .filter(Boolean)
          .join(', ')
      : t('deleted');
  const versus = (mine: HarvestEntry | null, theirs: HarvestEntry | null) => (
    <div class="versus">
      <span class="muted">{t('mine')}</span>
      <span>{describe(mine)}</span>
      <span class="muted">{t('theirs')}</span>
      <span>{describe(theirs)}</span>
    </div>
  );
  return (
    <Sheet title={t('needsAttention')} closeLabel={t('close')} onClose={props.onClose}>
      <div class="attention">
        {conflicts.length > 0 && (
          <section>
            <h3>{t('conflictTitle')}</h3>
            <p class="muted">{t('conflictText')}</p>
            <ul>
              {conflicts.map((conflict) => (
                <li key={conflict.op.opId}>
                  <strong>{nameOf(conflict.op.targetId)}</strong>
                  {versus(conflict.op.type === 'delete' ? null : conflict.op.entry, conflict.current)}
                  <div class="actions">
                    <button type="button" class="button quiet" onClick={() => onResolve(conflict, 'theirs')}>
                      {t('keepTheirs')}
                    </button>
                    <button type="button" class="button" onClick={() => onResolve(conflict, 'mine')}>
                      {t('takeMine')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {undone.length > 0 && (
          <section>
            <h3>{t('undoneTitle')}</h3>
            <p class="muted">{t('undoneText')}</p>
            <ul>
              {undone.map((change) => (
                <li key={change.item.id}>
                  <strong>{nameOf(change.item.targetId) || change.item.speciesName}</strong>
                  {versus(change.item.entry, change.current)}
                  <div class="actions">
                    <button type="button" class="button quiet" onClick={() => onSettle(change, false)}>
                      {t('letGo')}
                    </button>
                    <button type="button" class="button" onClick={() => onSettle(change, true)}>
                      {t(change.item.entry ? 'restore' : 'redoDelete')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {stored.replacedSave && (
          <section>
            <h3>{t('replacedTitle')}</h3>
            <p>{t('replacedText')}</p>
            <div class="actions">
              <button type="button" class="button" onClick={props.onUnderstood}>
                {t('understood')}
              </button>
            </div>
          </section>
        )}
      </div>
    </Sheet>
  );
}
