import { useRef, useState } from 'preact/hooks';
import { formatQuantity, unitLabel, UNITS } from '../core/harvest';
import type { HarvestEntry, IsoDate, Lang } from '../core/types';
import type { TextKey, T } from '../i18n';
import { errorKey } from './errors';
import { Sheet } from './Sheet';

export type HarvestDraft = Pick<HarvestEntry, 'date' | 'quantity' | 'unit' | 'quality' | 'notes'>;

const offered = (lang: Lang): readonly string[] =>
  lang === 'de' ? UNITS.filter((unit) => unit !== 'lb' && unit !== 'oz') : UNITS;

/**
 * "2,5" and "2.5" mean the same. Anything unclear is refused, never guessed: "1.500" is
 * one and a half thousand for a German, and "1,500" for an English reader.
 */
export function parseQuantity(input: string, lang: Lang): number | TextKey {
  const compact = input.trim().replace(/\s/g, '');
  if (!/^\d+([.,]\d+)?$/.test(compact)) return 'quantityInvalid';
  if ((lang === 'de' ? /^[1-9]\d*\.\d{3}$/ : /^[1-9]\d*,\d{3}$/).test(compact)) {
    return 'quantityUnclear';
  }
  const value = Number(compact.replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : 'quantityInvalid';
}

export function HarvestSheet(props: {
  title: string;
  place: string;
  entry: HarvestEntry | null;
  defaultUnit: string;
  today: IsoDate;
  lang: Lang;
  t: T;
  /** Resolves when the entry is safe on this device. */
  onSave: (draft: HarvestDraft) => Promise<void>;
  onDelete: (() => Promise<void>) | null;
  onClose: () => void;
}) {
  const { title, place, entry, defaultUnit, today, lang, t, onSave, onDelete, onClose } = props;
  const [quantity, setQuantity] = useState(entry ? formatQuantity(entry.quantity, lang) : '');
  const [unit, setUnit] = useState(entry?.unit ?? defaultUnit);
  const [date, setDate] = useState(entry?.date ?? today);
  const [quality, setQuality] = useState(entry?.quality ?? '');
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [error, setError] = useState<TextKey | null>(null);
  const isSaving = useRef(false);
  const [asking, setAsking] = useState(false);
  const units = [...new Set([...offered(lang), unit])];

  /** Once, however often it is tapped. A failure is said here: the sheet covers all else. */
  const store = async (action: () => Promise<void>) => {
    if (isSaving.current) return;
    isSaving.current = true;
    try {
      await action();
    } catch (cause) {
      console.error(cause);
      setError(errorKey(cause));
      isSaving.current = false;
    }
  };

  const submit = (event: Event) => {
    event.preventDefault();
    // An untouched amount keeps its full precision instead of the rounded display.
    const untouched = entry && quantity === formatQuantity(entry.quantity, lang);
    const value = untouched ? entry.quantity : parseQuantity(quantity, lang);
    if (typeof value === 'string') return setError(value);
    if (value <= 0) return setError('quantityInvalid');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('dateInvalid');
    const draft = { date, quantity: value, unit, quality: quality.trim(), notes: notes.trim() };
    void store(() => onSave(draft));
  };

  return (
    <Sheet title={entry ? t('editHarvest') : t('addHarvest')} closeLabel={t('close')} onClose={onClose}>
      <form class="harvest-form" onSubmit={submit} noValidate>
        <p class="form-target">
          <strong>{title}</strong>
          {place && place !== title && <span class="muted">{place}</span>}
        </p>
        <div class="quantity">
          <label for="harvest-quantity">{t('quantity')}</label>
          <input
            id="harvest-quantity"
            inputMode="decimal"
            autocomplete="off"
            enterkeyhint="done"
            autofocus={!entry}
            value={quantity}
            aria-invalid={error === 'quantityInvalid' || error === 'quantityUnclear'}
            onInput={(event) => {
              setQuantity(event.currentTarget.value);
              setError(null);
            }}
          />
        </div>
        <fieldset class="units">
          <legend>{t('unit')}</legend>
          {units.map((key) => (
            <label key={key} class="chip">
              <input type="radio" name="unit" checked={unit === key} onChange={() => setUnit(key)} />
              <span>{unitLabel(key, lang)}</span>
            </label>
          ))}
        </fieldset>
        <label class="field">
          {t('date')}
          <input
            type="date"
            value={date}
            aria-invalid={error === 'dateInvalid'}
            onInput={(event) => setDate(event.currentTarget.value)}
          />
        </label>
        <details open={Boolean(quality || notes)}>
          <summary>{t('optional')}</summary>
          <label class="field">
            {t('quality')}
            <input value={quality} onInput={(event) => setQuality(event.currentTarget.value)} />
          </label>
          <label class="field">
            {t('notes')}
            <textarea rows={2} value={notes} onInput={(event) => setNotes(event.currentTarget.value)} />
          </label>
        </details>
        {error && (
          <p class="error" role="alert">
            {t(error)}
          </p>
        )}
        {asking && onDelete ? (
          <div class="actions">
            <p>{t('deleteAsk')}</p>
            <button type="button" class="button quiet" onClick={() => setAsking(false)}>
              {t('cancel')}
            </button>
            <button type="button" class="button danger" onClick={() => void store(onDelete)}>
              {t('delete')}
            </button>
          </div>
        ) : (
          <div class="actions">
            {onDelete && (
              <button type="button" class="button quiet" onClick={() => setAsking(true)}>
                {t('delete')}
              </button>
            )}
            <button type="submit" class="button">
              {t('save')}
            </button>
          </div>
        )}
      </form>
    </Sheet>
  );
}
