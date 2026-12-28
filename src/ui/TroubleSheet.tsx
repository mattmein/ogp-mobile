import { useState } from 'preact/hooks';
import { SEVERITIES } from '../core/troubles';
import type { IsoDate, Lang, TroubleEntry } from '../core/types';
import { type TextKey, type T, wordFor } from '../i18n';
import type { StoredPhoto } from '../store/db';
import { Chips, DateField, EntryForm, isDate } from './EntryForm';
import { PhotoField, type PhotoDraft } from './PhotoField';

export type TroubleDraft = Omit<TroubleEntry, 'id'>;

export function TroubleSheet(props: {
  target: string;
  place: string;
  entry: TroubleEntry | null;
  /** Names used in this plan before. */
  names: string[];
  today: IsoDate;
  hasPlace: boolean;
  loadPhoto: (path: string) => Promise<Blob | null>;
  lang: Lang;
  t: T;
  onSave: (draft: TroubleDraft, photo?: StoredPhoto) => Promise<void>;
  onDelete: (() => Promise<void>) | null;
  onClose: () => void;
}) {
  const { entry, today, lang, t } = props;
  const [draft, setDraft] = useState<TroubleDraft>({
    date: today,
    what: 'pest',
    name: '',
    severity: 'low',
    treatment: '',
    notes: '',
    resolved: false,
    ...entry,
    photo: entry?.photo ?? null,
  });
  const [photo, setPhoto] = useState<PhotoDraft>({ path: draft.photo });
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<TextKey | null>(null);
  const set = (change: Partial<TroubleDraft>) => setDraft((now) => ({ ...now, ...change }));
  const severities = [...new Set<string>([...SEVERITIES, draft.severity])];

  const check = () => {
    if (!isDate(draft.date)) return 'dateInvalid';
    const { date, what, severity, resolved } = draft;
    const [name, treatment, notes] = [draft.name.trim(), draft.treatment.trim(), draft.notes.trim()];
    return () => props.onSave({ date, what, name, severity, treatment, notes, resolved, photo: photo.path }, photo.fresh);
  };
  return (
    <EntryForm
      title={t(entry ? 'editTrouble' : 'addTrouble')}
      target={props.target}
      place={props.place}
      error={error}
      onError={setError}
      isBusy={isBusy}
      check={check}
      onDelete={props.onDelete}
      t={t}
      onClose={props.onClose}
    >
      <PhotoField
        draft={photo}
        hasPlace={props.hasPlace}
        load={props.loadPhoto}
        t={t}
        edit={{ folder: 'pest_photos', today, onChange: setPhoto, onBusy: setBusy, onError: setError }}
      />
      {entry && (
        <label class="check">
          <input
            type="checkbox"
            checked={draft.resolved}
            onChange={(event) => set({ resolved: event.currentTarget.checked })}
          />
          {t('isResolved')}
        </label>
      )}
      <Chips
        legend={t('kind')}
        name="what"
        options={(['pest', 'disease'] as const).map((key) => ({ key, text: t(key) }))}
        value={draft.what}
        onChange={(what) => set({ what })}
      />
      <label class="field">
        {t('name')}
        <input
          list="trouble-names"
          autocomplete="off"
          placeholder={t('troubleHint')}
          value={draft.name}
          onInput={(event) => set({ name: event.currentTarget.value })}
        />
        <datalist id="trouble-names">
          {props.names.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </label>
      <Chips
        legend={t('severityLabel')}
        name="severity"
        options={severities.map((key) => ({ key, text: wordFor('level', key, lang) }))}
        value={draft.severity}
        onChange={(severity) => set({ severity })}
      />
      <DateField value={draft.date} isWrong={error === 'dateInvalid'} t={t} onChange={(date) => set({ date })} />
      <details open={Boolean(draft.treatment || draft.notes)}>
        <summary>{t('optionalTrouble')}</summary>
        <label class="field">
          {t('treatment')}
          <input value={draft.treatment} onInput={(event) => set({ treatment: event.currentTarget.value })} />
        </label>
        <label class="field">
          {t('notes')}
          <textarea rows={2} value={draft.notes} onInput={(event) => set({ notes: event.currentTarget.value })} />
        </label>
      </details>
    </EntryForm>
  );
}
