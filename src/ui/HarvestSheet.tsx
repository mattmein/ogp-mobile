import { useState } from 'preact/hooks';
import { formatQuantity, unitLabel, UNITS } from '../core/harvest';
import type { HarvestEntry, IsoDate, Lang } from '../core/types';
import type { TextKey, T } from '../i18n';
import { Chips, DateField, EntryForm, isDate } from './EntryForm';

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
  const { title, place, entry, defaultUnit, today, lang, t, onSave } = props;
  const [quantity, setQuantity] = useState(entry ? formatQuantity(entry.quantity, lang) : '');
  const [unit, setUnit] = useState(entry?.unit ?? defaultUnit);
  const [date, setDate] = useState(entry?.date ?? today);
  const [quality, setQuality] = useState(entry?.quality ?? '');
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [error, setError] = useState<TextKey | null>(null);
  const units = [...new Set([...offered(lang), unit])];

  const check = () => {
    // An untouched amount keeps its full precision instead of the rounded display.
    const untouched = entry && quantity === formatQuantity(entry.quantity, lang);
    const value = untouched ? entry.quantity : parseQuantity(quantity, lang);
    if (typeof value === 'string') return value;
    if (value <= 0) return 'quantityInvalid';
    if (!isDate(date)) return 'dateInvalid';
    const draft = { date, quantity: value, unit, quality: quality.trim(), notes: notes.trim() };
    return () => onSave(draft);
  };

  return (
    <EntryForm
      title={entry ? t('editHarvest') : t('addHarvest')}
      target={title}
      place={place}
      error={error}
      onError={setError}
      check={check}
      onDelete={props.onDelete}
      t={t}
      onClose={props.onClose}
    >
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
      <Chips
        legend={t('unit')}
        name="unit"
        options={units.map((key) => ({ key, text: unitLabel(key, lang) }))}
        value={unit}
        onChange={setUnit}
      />
      <DateField value={date} isWrong={error === 'dateInvalid'} t={t} onChange={setDate} />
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
    </EntryForm>
  );
}
