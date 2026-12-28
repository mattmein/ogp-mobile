import { useState } from 'preact/hooks';
import { bedLabel, plantLabel } from '../core/names';
import type { Lang, OwnTask, PlanModel } from '../core/types';
import type { TextKey, T } from '../i18n';
import { DateField, EntryForm, isDate } from './EntryForm';

export type TaskDraft = Omit<OwnTask, 'id'>;

/** Desktop: SOIL_CONTAINER_TYPES. Its form offers these beds only. */
const BED_TYPES = ['GARDEN_BED', 'RAISED_BED', 'CONTAINER', 'CONTAINER_ROUND', 'WALL_PLANTER'];
export const canHaveTask = (plan: PlanModel, id: string): boolean =>
  BED_TYPES.includes(plan.bedById.get(id)?.objectType ?? '');

/** Five pots called "Kübel" are told apart by what grows in them. */
function bedOptions(plan: PlanModel, lang: Lang): { id: string; text: string }[] {
  const beds = plan.beds
    .filter(({ id }) => canHaveTask(plan, id))
    .map((bed) => ({ id: bed.id, label: bedLabel(bed, lang), plantIds: bed.plantIds }));
  return beds
    .map(({ id, label, plantIds }) => {
      const isUnique = beds.filter((bed) => bed.label === label).length === 1;
      const plants = plantIds.flatMap((plantId) => plan.plantById.get(plantId) ?? []);
      const contents = isUnique ? '' : [...new Set(plants.map((plant) => plantLabel(plant, lang)))].join(', ');
      return { id, text: contents ? `${label} (${contents})` : label };
    })
    .sort((a, b) => a.text.localeCompare(b.text, lang, { numeric: true }));
}

/** Something the gardener wants to do. */
export function TaskSheet(props: {
  plan: PlanModel;
  entry: OwnTask | null;
  /** What a new task starts with. */
  date: string;
  bedId: string | null;
  lang: Lang;
  t: T;
  onSave: (draft: TaskDraft) => Promise<void>;
  onDelete: (() => Promise<void>) | null;
  onClose: () => void;
}) {
  const { plan, entry, lang, t } = props;
  const [draft, setDraft] = useState<TaskDraft>({
    title: entry?.title ?? '',
    date: entry ? entry.date : props.date,
    bedId: entry ? entry.bedId : props.bedId,
    notes: entry?.notes ?? '',
  });
  const [error, setError] = useState<TextKey | null>(null);
  const set = (change: Partial<TaskDraft>) => {
    setDraft((now) => ({ ...now, ...change }));
    setError(null);
  };
  const beds = bedOptions(plan, lang);

  const check = () => {
    const title = draft.title.trim();
    if (!title) return 'taskEmpty';
    if (draft.date && !isDate(draft.date)) return 'dateInvalid';
    return () => props.onSave({ ...draft, title, notes: draft.notes.trim() });
  };
  return (
    <EntryForm
      title={t(entry ? 'editTask' : 'addTask')}
      error={error}
      onError={setError}
      check={check}
      onDelete={props.onDelete}
      t={t}
      onClose={props.onClose}
    >
      <label class="field">
        {t('taskTitle')}
        <input
          autocomplete="off"
          enterkeyhint="done"
          value={draft.title}
          aria-invalid={error === 'taskEmpty'}
          onInput={(event) => set({ title: event.currentTarget.value })}
        />
      </label>
      <DateField value={draft.date} isWrong={error === 'dateInvalid'} t={t} onChange={(date) => set({ date })} />
      <label class="field">
        {t('bed')}
        <select value={draft.bedId ?? ''} onChange={(event) => set({ bedId: event.currentTarget.value || null })}>
          <option value="">{t('withoutBed')}</option>
          {draft.bedId && !beds.some(({ id }) => id === draft.bedId) && (
            <option value={draft.bedId}>{t('removedPlant')}</option>
          )}
          {beds.map(({ id, text }) => (
            <option key={id} value={id}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <label class="field">
        {t('notes')}
        <textarea rows={2} value={draft.notes} onInput={(event) => set({ notes: event.currentTarget.value })} />
      </label>
    </EntryForm>
  );
}
