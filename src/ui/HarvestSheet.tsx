import { useState } from 'preact/hooks';
import { formatQuantity, unitLabel, UNITS } from '../core/harvest';
import type { HarvestEntry, IsoDate, Lang } from '../core/types';
import type { T } from '../i18n';
import { Sheet } from './Sheet';

export type HarvestDraft = Pick<HarvestEntry, 'date' | 'quantity' | 'unit' | 'quality' | 'notes'>;

const offered = (lang: Lang): readonly string[] =>
  lang === 'de' ? UNITS.filter((unit) => unit !== 'lb' && unit !== 'oz') : UNITS;

/** "2,5" and "2.5" mean the same; anything unclear is refused, never guessed. */
export function parseQuantity(input: string): number | null {
  const compact = input.trim().replace(/\s/g, '');
  if (!/^\d+([.,]\d+)?$/.test(compact)) return null;
  const value = Number(compact.replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function HarvestSheet(props: {
  title: string;
  place: string;
  entry: HarvestEntry | null;
  defaultUnit: string;
  today: IsoDate;
  lang: Lang;
  t: T;
  onSave: (draft: HarvestDraft) => void;
  onDelete: (() => void) | null;
  onClose: () => void;
}) {
  const { title, place, entry, defaultUnit, today, lang, t, onSave, onDelete, onClose } = props;
  const [quantity, setQuantity] = useState(entry ? formatQuantity(entry.quantity, lang) : '');
  const [unit, setUnit] = useState(entry?.unit ?? defaultUnit);
  const [date, setDate] = useState(entry?.date ?? today);
  const [quality, setQuality] = useState(entry?.quality ?? '');
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [error, setError] = useState<'quantityInvalid' | 'dateInvalid' | null>(null);
  const [asking, setAsking] = useState(false);
  const units = [...new Set([...offered(lang), unit])];

  const submit = (event: Event) => {
    event.preventDefault();
    // An untouched amount keeps its full precision instead of the rounded display.
    const untouched = entry && quantity === formatQuantity(entry.quantity, lang);
    const value = untouched ? entry.quantity : parseQuantity(quantity);
    if (value === null || value <= 0) return setError('quantityInvalid');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('dateInvalid');
    onSave({ date, quantity: value, unit, quality: quality.trim(), notes: notes.trim() });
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
            aria-invalid={error === 'quantityInvalid'}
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
            <button type="button" class="button danger" onClick={onDelete}>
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
