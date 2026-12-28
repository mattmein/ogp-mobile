import { useState } from 'preact/hooks';
import type { IsoDate, NoteEntry } from '../core/types';
import type { TextKey, T } from '../i18n';
import type { StoredPhoto } from '../store/db';
import { DateField, EntryForm, isDate } from './EntryForm';
import { PhotoField, type PhotoDraft } from './PhotoField';

export type NoteDraft = Pick<NoteEntry, 'date' | 'text' | 'photo'>;

export function NoteSheet(props: {
  /** What the pin stands on. */
  place: string;
  entry: NoteEntry | null;
  today: IsoDate;
  hasPlace: boolean;
  loadPhoto: (path: string) => Promise<Blob | null>;
  t: T;
  onSave: (draft: NoteDraft, photo?: StoredPhoto) => Promise<void>;
  onDelete: (() => Promise<void>) | null;
  onClose: () => void;
}) {
  const { entry, today, t } = props;
  const [text, setText] = useState(entry?.text ?? '');
  const [date, setDate] = useState(entry?.date ?? today);
  const [photo, setPhoto] = useState<PhotoDraft>({ path: entry?.photo ?? null });
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<TextKey | null>(null);

  const check = () => {
    if (!text.trim() && !photo.path) return 'noteEmpty';
    if (!isDate(date)) return 'dateInvalid';
    return () => props.onSave({ date, text: text.trim(), photo: photo.path }, photo.fresh);
  };
  return (
    <EntryForm
      title={t(entry ? 'editNote' : 'addNote')}
      target={props.place || t('wholeGarden')}
      place=""
      error={error}
      onError={setError}
      isBusy={isBusy}
      check={check}
      onDelete={props.onDelete}
      t={t}
      onClose={props.onClose}
    >
      <label class="field">
        {t('noteText')}
        <textarea
          rows={4}
          value={text}
          aria-invalid={error === 'noteEmpty'}
          onInput={(event) => {
            setText(event.currentTarget.value);
            setError(null);
          }}
        />
      </label>
      <PhotoField
        draft={photo}
        hasPlace={props.hasPlace}
        load={props.loadPhoto}
        t={t}
        edit={{ folder: 'journal_photos', today, onChange: setPhoto, onBusy: setBusy, onError: setError }}
      />
      <DateField value={date} isWrong={error === 'dateInvalid'} t={t} onChange={setDate} />
    </EntryForm>
  );
}
