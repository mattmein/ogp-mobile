import { formatQuantity, unitLabel } from '../core/harvest';
import { targetLabel } from '../core/names';
import type { Entry, Lang, Op, Tick } from '../core/types';
import { formatDate, type T } from '../i18n';
import type { Undone } from '../store/ledger';
import type { Conflict, Snapshot } from '../store/session';
import { troubleText } from './details';
import { Sheet } from './Sheet';
import { taskName, tickText } from './tasks';

/** The cases the app never decides on its own. */
export function AttentionSheet(props: {
  snapshot: Snapshot;
  lang: Lang;
  t: T;
  onResolve: (conflict: Conflict, choice: 'mine' | 'theirs') => void;
  onSettle: (undone: Undone, again: boolean) => void;
  onUnderstood: () => void;
  onClose: () => void;
}) {
  const { snapshot, lang, t, onResolve, onSettle } = props;
  const { conflicts, undone, stored, plan } = snapshot;
  const nameOf = (kind: Op['kind'], targetId: string): string => {
    if (kind === 'note') return t('notes');
    if (kind === 'task') return t('ownTask');
    return kind === 'tick' ? taskName(plan, targetId, lang) : targetLabel(plan, targetId, lang);
  };
  const describe = (kind: Op['kind'], entry: Entry | null): string => {
    if (kind === 'tick') return tickText(entry as Tick | null, lang, t);
    if (!entry || 'status' in entry) return t('deleted');
    const photo = 'photo' in entry && entry.photo ? t('photo') : '';
    if ('severity' in entry) {
      const { title, about } = troubleText(entry, lang, t);
      return [title, about, photo].filter(Boolean).join(' · ');
    }
    const date = entry.date && formatDate(entry.date, lang, true);
    const own =
      'quantity' in entry
        ? [`${formatQuantity(entry.quantity, lang)} ${unitLabel(entry.unit, lang)}`, date, entry.quality, entry.notes]
        : 'title' in entry
          ? [entry.title, date, entry.notes]
          : [entry.text, date, photo];
    return own.filter(Boolean).join(', ');
  };
  const versus = (kind: Op['kind'], mine: Entry | null, theirs: Entry | null) => (
    <div class="versus">
      <span class="muted">{t('mine')}</span>
      <span>{describe(kind, mine)}</span>
      <span class="muted">{t('theirs')}</span>
      <span>{describe(kind, theirs)}</span>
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
                  <strong>{nameOf(conflict.op.kind, conflict.op.targetId)}</strong>
                  {versus(conflict.op.kind, conflict.op.type === 'delete' ? null : conflict.op.entry, conflict.current)}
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
                  <strong>
                    {nameOf(change.item.kind, change.item.targetId) || change.item.speciesName || t('removedPlant')}
                  </strong>
                  {versus(change.item.kind, change.item.entry, change.current)}
                  <div class="actions">
                    <button type="button" class="button quiet" onClick={() => onSettle(change, false)}>
                      {t('letGo')}
                    </button>
                    <button type="button" class="button" onClick={() => onSettle(change, true)}>
                      {t(
                        change.item.kind === 'tick'
                          ? change.item.entry
                            ? 'tickAgain'
                            : 'openAgain'
                          : change.item.entry
                            ? 'restore'
                            : 'redoDelete',
                      )}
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
