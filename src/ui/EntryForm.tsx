import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { TextKey, T } from '../i18n';
import { errorKey } from './errors';
import { Sheet } from './Sheet';

/** The frame of every form for an entry: saves once, says what is wrong, asks before it deletes. */
export function EntryForm(props: {
  title: string;
  /** What the entry belongs to, if that is not part of the form. */
  target?: string;
  place?: string;
  error: TextKey | null;
  onError: (error: TextKey | null) => void;
  /** Something is not ready to be saved. */
  isBusy?: boolean;
  /** What is wrong, or the action that saves; it resolves when the entry is safe on this device. */
  check: () => TextKey | (() => Promise<void>);
  onDelete: (() => Promise<void>) | null;
  t: T;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const { title, target, place, error, onError, check, onDelete, t } = props;
  const isSaving = useRef(false);
  const [asking, setAsking] = useState(false);

  /** Once, however often it is tapped. A failure is said here: the sheet covers all else. */
  const store = async (action: () => Promise<void>) => {
    if (isSaving.current) return;
    isSaving.current = true;
    try {
      await action();
    } catch (cause) {
      console.error(cause);
      onError(errorKey(cause));
      isSaving.current = false;
    }
  };

  return (
    <Sheet title={title} closeLabel={t('close')} onClose={props.onClose}>
      <form
        class="entry-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (props.isBusy) return;
          const next = check();
          if (typeof next === 'string') onError(next);
          else void store(next);
        }}
      >
        {target && (
          <p class="form-target">
            <strong>{target}</strong>
            {place && place !== target && <span class="muted">{place}</span>}
          </p>
        )}
        {props.children}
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
            <button type="submit" class="button" disabled={props.isBusy}>
              {t('save')}
            </button>
          </div>
        )}
      </form>
    </Sheet>
  );
}

export const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value);

export function DateField(props: { value: string; isWrong: boolean; t: T; onChange: (value: string) => void }) {
  return (
    <label class="field">
      {props.t('date')}
      <input
        type="date"
        value={props.value}
        aria-invalid={props.isWrong}
        onInput={(event) => props.onChange(event.currentTarget.value)}
      />
    </label>
  );
}

/** One of a few, side by side. */
export function Chips<K extends string>(props: {
  legend: string;
  name: string;
  options: readonly { key: K; text: string }[];
  value: string;
  onChange: (key: K) => void;
}) {
  return (
    <fieldset class="chips">
      <legend>{props.legend}</legend>
      {props.options.map(({ key, text }) => (
        <label key={key} class="chip">
          <input
            type="radio"
            name={props.name}
            checked={props.value === key}
            onChange={() => props.onChange(key)}
          />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}
