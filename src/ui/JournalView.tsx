import { useMemo, useState } from 'preact/hooks';
import type { Area } from '../core/areas';
import { strictIsoDate } from '../core/plan';
import type { Lang, PlanModel } from '../core/types';
import { formatDate, type T } from '../i18n';
import { troubleText } from './details';
import { UiIcon } from './icons';
import { type NoteRow, type TroubleRow, troubleRows } from './journal';

/** Pests, diseases and notes of the garden or a part of it. */
export function JournalView(props: {
  plan: PlanModel;
  notes: NoteRow[];
  area: Area;
  canEnter: boolean;
  lang: Lang;
  t: T;
  onAdd: (kind: 'trouble' | 'note') => void;
  onTrouble: (row: TroubleRow) => void;
  onNote: (row: NoteRow) => void;
}) {
  const { plan, notes, area, canEnter, lang, t } = props;
  const troubles = useMemo(() => troubleRows(plan, lang, area), [plan, lang, area]);
  const [all, setAll] = useState(false);
  const open = troubles.filter(({ entry }) => !entry.resolved);
  const over = troubles.length - open.length;

  const head = (title: string, kind: 'trouble' | 'note') => (
    <div class="list-head">
      <h3>{title}</h3>
      {canEnter && (
        <button
          type="button"
          class="add"
          aria-label={t(kind === 'trouble' ? 'addTrouble' : 'addNote')}
          onClick={() => props.onAdd(kind)}
        >
          <UiIcon name="plus" />
        </button>
      )}
    </div>
  );
  return (
    <div class="list board">
      <section class="activity">
        {head(t('troubles'), 'trouble')}
        {open.length === 0 && <p class="muted none">{t('noTroubles')}</p>}
        <ul>
          {(all ? troubles : open).map((row) => {
            const { title, about } = troubleText(row.entry, lang, t);
            return (
              <li key={`${row.targetId} ${row.entry.id}`}>
                <button type="button" class="row" onClick={() => props.onTrouble(row)}>
                  <span class="row-main">
                    <span class={`row-title ${row.entry.resolved ? 'muted' : ''}`}>{title}</span>
                    <span class="row-sub">{row.place || t('removedPlant')}</span>
                    <span class="row-sub">{about}</span>
                  </span>
                  {row.entry.photo && <UiIcon name="camera" size={20} />}
                </button>
              </li>
            );
          })}
        </ul>
        {over > 0 && !all && (
          <button type="button" class="text-button" onClick={() => setAll(true)}>
            {t('showResolved', { n: over })}
          </button>
        )}
      </section>
      <section class="activity">
        {head(t('journalNotes'), 'note')}
        {notes.length === 0 && <p class="muted none">{t('noNotes')}</p>}
        <ul>
          {notes.map((row) => {
            const date = strictIsoDate(row.note.date);
            return (
              <li key={row.note.id}>
                <button type="button" class="row" onClick={() => props.onNote(row)}>
                  <span class="row-main">
                    <span class="row-title note-text">{row.note.text || t('photo')}</span>
                    <span class="row-sub">
                      {[date && formatDate(date, lang, true), row.place].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {row.note.photo && <UiIcon name="camera" size={20} />}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
