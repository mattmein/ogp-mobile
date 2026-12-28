/** What the calendar and harvest lists show, computed without any UI. */
import { type Area, isIn, ORCHARD } from '../core/areas';
import { ACTIVITY_KINDS, concerns, tasksBetween } from '../core/calendar';
import { entriesOf } from '../core/harvest';
import { bedLabel, plantLabel, plantsLabel, speciesLabel } from '../core/names';
import { isDict } from '../core/plan';
import type { ActivityKind, HarvestEntry, IsoDate, Lang, Plant, PlanModel, Task } from '../core/types';

export interface CalendarRow {
  task: Task;
  label: string;
  count: number;
  /** So many more it is about stand outside the area that is shown: a tick counts for them, too. */
  others: number;
  /** Names of the beds it concerns; empty when a single area is shown anyway. */
  places: string[];
}

export function calendarRow(plan: PlanModel, task: Task, lang: Lang, area: Area): CalendarRow {
  const all = plan.plants.filter((plant) => concerns(task, plant));
  const plants = all.filter((plant) => isIn(area, plant));
  const bedIds = task.bedId ? [task.bedId] : [...new Set(plants.map((p) => p.bedId ?? ''))];
  const [first, ...more] = plants;
  const label = first && (task.period ? plantsLabel([first, ...more], lang) : speciesLabel(first, lang));
  return {
    task,
    label: label ?? task.name ?? task.speciesKey,
    count: plants.length,
    others: all.length - plants.length,
    places: area
      ? []
      : bedIds.flatMap((id) => {
          const bed = plan.bedById.get(id);
          return bed ? [bedLabel(bed, lang)] : [];
        }),
  };
}

export function calendarSections(
  plan: PlanModel,
  tasks: Task[],
  lang: Lang,
  area: Area,
): { kind: ActivityKind; rows: CalendarRow[] }[] {
  return ACTIVITY_KINDS.flatMap((kind) => {
    const rows = tasks
      .filter((task) => task.kind === kind)
      .map((task) => calendarRow(plan, task, lang, area))
      .sort((a, b) => a.task.start.localeCompare(b.task.start) || a.label.localeCompare(b.label, lang));
    return rows.length ? [{ kind, rows }] : [];
  });
}

export interface HarvestRow {
  key: string;
  label: string;
  varieties: string;
  /** The plants (or the bed) this row stands for. */
  targetIds: string[];
  /** Where a new entry goes (ADR-003): the plant with the latest one, else the first. */
  targetId: string;
  isBed: boolean;
  edible: boolean;
  inSeason: boolean;
  entries: { targetId: string; entry: HarvestEntry }[];
}

export interface HarvestGroup {
  /** Null: other plants outside any bed, or (with `gone`) entries of removed plants. */
  area: Area;
  /** The bed's name. */
  title: string | null;
  gone: boolean;
  rows: HarvestRow[];
}

export function harvestGroups(
  plan: PlanModel,
  lang: Lang,
  area: Area,
  today: IsoDate,
): HarvestGroup[] {
  const harvests = tasksBetween(plan, today, today).filter((task) => task.kind === 'harvest');
  const isRipe = (id: string) => {
    const plant = plan.plantById.get(id);
    return !!plant?.edible && harvests.some((task) => concerns(task, plant));
  };
  const row = (
    label: string,
    targetIds: string[],
    flags: Partial<Pick<HarvestRow, 'varieties' | 'isBed' | 'edible' | 'inSeason'>>,
  ): HarvestRow => {
    const entries = entriesOf(plan.harvestLogs, targetIds);
    return {
      key: targetIds[0] ?? label,
      label,
      varieties: '',
      targetIds,
      targetId: entries[0]?.targetId ?? targetIds[0] ?? '',
      isBed: false,
      edible: false,
      inSeason: false,
      entries,
      ...flags,
    };
  };

  const plantRows = (ids: string[]): HarvestRow[] => {
    const groups = new Map<string, string[]>();
    for (const id of ids) {
      const plant = plan.plantById.get(id);
      if (!plant) continue;
      // Trees are harvested one by one, everything else as "the carrots of this bed".
      const key =
        plant.objectType === 'TREE' ? id : `${plant.speciesKey}\n${plantLabel(plant, lang)}`;
      groups.set(key, [...(groups.get(key) ?? []), id]);
    }
    return [...groups.values()]
      .flatMap((targetIds) => {
        const plant = plan.plantById.get(targetIds[0] ?? '');
        if (!plant) return [];
        const varieties = new Set(targetIds.map((id) => plan.plantById.get(id)?.variety ?? ''));
        return [
          row(plantLabel(plant, lang), targetIds, {
            varieties: [...varieties].filter(Boolean).sort().join(', '),
            edible: plant.edible,
            inSeason: targetIds.some(isRipe),
          }),
        ];
      })
      .sort(
        (a, b) =>
          Number(b.inSeason) - Number(a.inSeason) ||
          a.label.localeCompare(b.label, lang, { numeric: true }),
      );
  };

  const groups: HarvestGroup[] = plan.beds
    .filter((bed) => (area ? bed.id === area : bed.plantIds.length || bed.id in plan.harvestLogs))
    .map((bed) => ({
      area: bed.id,
      title: bedLabel(bed, lang),
      gone: false,
      rows: [
        ...plantRows(bed.plantIds),
        row('', [bed.id], { isBed: true, edible: true }),
      ],
    }));
  const outside = (which: Area, isMember: (plant: Plant) => boolean) => {
    const ids = plan.plants.filter((plant) => !plant.bedId && isMember(plant)).map(({ id }) => id);
    if (ids.length) groups.push({ area: which, title: null, gone: false, rows: plantRows(ids) });
  };
  if (!area || area === ORCHARD) outside(ORCHARD, (plant) => plant.inOrchard);
  if (area) return groups;
  outside(null, (plant) => !plant.inOrchard);
  // A harvest history outlives its plant; the desktop keeps showing it, so do we.
  const gone = Object.entries(plan.harvestLogs).filter(
    ([id]) => !plan.plantById.has(id) && !plan.bedById.has(id),
  );
  if (gone.length) {
    groups.push({
      area: null,
      title: null,
      gone: true,
      rows: gone.map(([id, raw]) =>
        row(isDict(raw) && typeof raw.species_name === 'string' ? raw.species_name : '?', [id], {
          edible: true,
        }),
      ),
    });
  }
  return groups;
}

/** "12,5 kg, 3 Bund" of one year; amounts of different units are never added up. */
export function totalsOfYear(
  entries: { entry: HarvestEntry }[],
  year: number,
): { unit: string; total: number }[] {
  const totals = new Map<string, number>();
  for (const { entry } of entries) {
    if (!entry.date.startsWith(`${year}-`)) continue;
    totals.set(entry.unit, (totals.get(entry.unit) ?? 0) + entry.quantity);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([unit, total]) => ({ unit, total }));
}
