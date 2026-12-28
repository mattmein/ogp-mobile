import { type Area, membersOf, ORCHARD } from '../core/areas';
import { bedLabel } from '../core/names';
import { ownTasksOf } from '../core/tasks';
import type { Bed, Lang, PlanModel } from '../core/types';
import { type T, translator } from '../i18n';
import { Sheet } from './Sheet';

export function areaLabel(plan: PlanModel, area: Area, lang: Lang): string {
  const bed = plan.bedById.get(area ?? '');
  return bed ? bedLabel(bed, lang) : translator(lang)(area === ORCHARD ? 'orchard' : 'wholeGarden');
}

export function AreaPicker(props: {
  plan: PlanModel;
  area: Area;
  lang: Lang;
  t: T;
  onPick: (area: Area) => void;
  onClose: () => void;
}) {
  const { plan, lang, t, onPick } = props;
  // A bed with nothing in it has nothing to show.
  const isUsed = ({ id, plantIds }: Bed) =>
    plantIds.length > 0 || plan.succession.some((s) => s.bedId === id) || ownTasksOf(plan, id).length > 0;
  const beds = plan.beds
    .filter(isUsed)
    .map((bed) => ({ id: bed.id, label: bedLabel(bed, lang), count: bed.plantIds.length }))
    .sort((a, b) => a.label.localeCompare(b.label, lang, { numeric: true }));
  const trees = membersOf(plan, ORCHARD).length;
  const choice = (id: Area, label: string, count?: number) => (
    <button key={id} type="button" class="choice" aria-pressed={id === props.area} onClick={() => onPick(id)}>
      <span>{label}</span>
      {count !== undefined && <span class="muted">{count === 1 ? t('onePlant') : t('plants', { n: count })}</span>}
    </button>
  );
  return (
    <Sheet title={t('chooseArea')} closeLabel={t('close')} onClose={props.onClose}>
      {choice(null, t('wholeGarden'))}
      {trees > 0 && choice(ORCHARD, t('orchard'), trees)}
      {beds.map(({ id, label, count }) => choice(id, label, count))}
    </Sheet>
  );
}
