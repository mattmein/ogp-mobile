import { bedLabel } from '../core/names';
import type { Lang, PlanModel } from '../core/types';
import type { T } from '../i18n';
import { Sheet } from './Sheet';

export function BedPicker(props: {
  plan: PlanModel;
  bedId: string | null;
  lang: Lang;
  t: T;
  onPick: (bedId: string | null) => void;
  onClose: () => void;
}) {
  const { plan, bedId, lang, t, onPick } = props;
  // A bed with nothing in it has nothing to show.
  const beds = plan.beds
    .filter((bed) => bed.plantIds.length || plan.succession.some((s) => s.bedId === bed.id))
    .map((bed) => ({ id: bed.id, label: bedLabel(bed, lang), count: bed.plantIds.length }))
    .sort((a, b) => a.label.localeCompare(b.label, lang, { numeric: true }));
  return (
    <Sheet title={t('chooseArea')} closeLabel={t('close')} onClose={props.onClose}>
      <button type="button" class="choice" aria-pressed={!bedId} onClick={() => onPick(null)}>
        {t('wholeGarden')}
      </button>
      {beds.map((bed) => (
        <button
          key={bed.id}
          type="button"
          class="choice"
          aria-pressed={bed.id === bedId}
          onClick={() => onPick(bed.id)}
        >
          <span>{bed.label}</span>
          <span class="muted">
            {bed.count === 1 ? t('onePlant') : t('plants', { n: bed.count })}
          </span>
        </button>
      ))}
    </Sheet>
  );
}
