/** What the calendar and harvest lists show, computed without any UI. */
import { ACTIVITY_KINDS, tasksBetween } from '../core/calendar';
import { entriesOf } from '../core/harvest';
import { bedLabel, plantLabel, speciesLabel } from '../core/names';
import { isDict } from '../core/plan';
import type { ActivityKind, HarvestEntry, IsoDate, Lang, PlanModel, Task } from '../core/types';

export interface CalendarRow {
  id: string;
  label: string;
  speciesKey: string;
  start: IsoDate;
  end: IsoDate;
  count: number;
  /** Names of the beds it concerns; empty when a single bed is shown anyway. */
  places: string[];
}

export function calendarSections(
  plan: PlanModel,
  tasks: Task[],
  lang: Lang,
  bedId: string | null,
): { kind: ActivityKind; rows: CalendarRow[] }[] {
  return ACTIVITY_KINDS.flatMap((kind) => {
    const rows = tasks
      .filter((task) => task.kind === kind)
      .map((task): CalendarRow => {
        const plants = task.bedId
          ? []
          : plan.plants.filter(
              (p) => p.speciesKey === task.speciesKey && p.calendar && (!bedId || p.bedId === bedId),
            );
        const bedIds = task.bedId ? [task.bedId] : [...new Set(plants.map((p) => p.bedId ?? ''))];
        const first = plants[0];
        return {
          id: task.id,
          label: first ? speciesLabel(first, lang) : (task.name ?? task.speciesKey),
          speciesKey: task.speciesKey,
          start: task.start,
          end: task.end,
          count: plants.length,
          places: bedId
            ? []
            : bedIds.flatMap((id) => {
                const bed = plan.bedById.get(id);
                return bed ? [bedLabel(bed, lang)] : [];
              }),
        };
      })
      .sort((a, b) => a.start.localeCompare(b.start) || a.label.localeCompare(b.label, lang));
    return rows.length ? [{ kind, rows }] : [];
  });
}

export interface HarvestRow {
  key: string;
  label: string;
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
  bedId: string | null;
  /** Null: plants outside any bed, or (with `gone`) entries of removed plants. */
  title: string | null;
  gone: boolean;
  rows: HarvestRow[];
}

export function harvestGroups(
  plan: PlanModel,
  lang: Lang,
  bedId: string | null,
  today: IsoDate,
): HarvestGroup[] {
  const ripe = new Set(
    tasksBetween(plan, today, today)
      .filter((task) => task.kind === 'harvest')
      .map((task) => task.speciesKey),
  );
  const row = (
    label: string,
    targetIds: string[],
    flags: Partial<Pick<HarvestRow, 'isBed' | 'edible' | 'inSeason'>>,
  ): HarvestRow => {
    const entries = entriesOf(plan.harvestLogs, targetIds);
    return {
      key: targetIds[0] ?? label,
      label,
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
    const seen = new Map<string, number>();
    const rows = [...groups.values()].flatMap((targetIds) => {
      const plant = plan.plantById.get(targetIds[0] ?? '');
      if (!plant) return [];
      const label = plantLabel(plant, lang);
      const n = (seen.get(label) ?? 0) + 1;
      seen.set(label, n);
      const result = row(label, targetIds, {
        edible: plant.edible,
        inSeason: plant.edible && ripe.has(plant.speciesKey),
      });
      return [{ result, label, n }];
    });
    // Two apple trees need telling apart; one does not.
    for (const { result, label, n } of rows) {
      if ((seen.get(label) ?? 0) > 1) result.label = `${label} ${n}`;
    }
    return rows
      .map(({ result }) => result)
      .sort(
        (a, b) =>
          Number(b.inSeason) - Number(a.inSeason) ||
          a.label.localeCompare(b.label, lang, { numeric: true }),
      );
  };

  const groups: HarvestGroup[] = plan.beds
    .filter((bed) => (bedId ? bed.id === bedId : bed.plantIds.length || bed.id in plan.harvestLogs))
    .map((bed) => ({
      bedId: bed.id,
      title: bedLabel(bed, lang),
      gone: false,
      rows: [
        ...plantRows(bed.plantIds),
        row('', [bed.id], { isBed: true, edible: true }),
      ],
    }));
  if (bedId) return groups;

  const loose = plan.plants.filter((p) => !p.bedId).map((p) => p.id);
  if (loose.length) {
    groups.push({ bedId: null, title: null, gone: false, rows: plantRows(loose) });
  }
  // A harvest history outlives its plant; the desktop keeps showing it, so do we.
  const gone = Object.entries(plan.harvestLogs).filter(
    ([id]) => !plan.plantById.has(id) && !plan.bedById.has(id),
  );
  if (gone.length) {
    groups.push({
      bedId: null,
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
