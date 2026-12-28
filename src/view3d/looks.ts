/**
 * What a plant looks like: the desktop's tables (`src/data/looks.json`, written by
 * `tools/plant_looks.py`) and its rules for finding the right row and the season.
 */
import { addDays, isoYear, monthStart, parseFrost } from '../core/dates';
import { timesBetween } from '../core/seasons';
import type { IsoDate, Period, Plant, PlanModel, RawObject } from '../core/types';
import data from '../data/looks.json';

export interface Flower {
  /** star: single flowers; cluster: balls; puff: spikes; umbel: flat plates. */
  kind: 'star' | 'cluster' | 'puff' | 'umbel';
  color: string;
  light: string;
  eye?: string;
  petals?: number;
  n: number;
  double?: boolean;
}

/** One row of the table. Months are those of the northern hemisphere. */
export interface Look {
  form: string;
  shape: string;
  trunk?: number;
  leaf: string;
  /** Not from the table: the colour somebody has given this plant's leaves. */
  tint?: string;
  bark: string;
  narrow?: boolean;
  frilly?: boolean;
  /** The palette in autumn; only plants that lose their leaves have one. */
  autumn?: string;
  /** A bulb: the months it has leaves at all. */
  leaves?: number[];
  bloom?: number[];
  /** Flowers whatever the frost does. */
  hardy?: boolean;
  /** Flowers on bare wood; and its share of leaves until it has flowered. */
  onWood?: boolean;
  early?: number;
  fruiting?: number[];
  /** Ripe so many weeks after the last frost. */
  weeks?: number[];
  flower?: Flower;
  fruit?: { kind: string; color: string; n: number; small?: boolean };
  pods?: { color: string; n: number };
  bulb?: string;
  head?: string;
  rib?: string;
  profile?: string;
}

type Table<T> = Record<string, T>;
const tables = data as unknown as {
  names: [string, string][];
  exact: Table<string>;
  aliases: Table<string>;
  categories: Table<string>;
  defaults: Table<string>;
  palettes: Table<[string, string, string]>;
  species: Table<Look>;
  groups: Table<Look>;
  heights: Table<number>;
  estimates: Table<number>;
  estimatesByType: Table<number>;
};
export const { palettes, heights, estimates, estimatesByType } = tables;

// --- which row: desktop core/plant_art/resolve.py ------------------------------------

const normalise = (name: string) => name.toLowerCase().replace(/[\s\-_]+/g, ' ').trim();
const normalised = (table: Table<string>) =>
  new Map(Object.entries(table).map(([key, stem]) => [normalise(key), stem]));

const keys = tables.names.map(([key, stem]) => {
  const name = normalise(key);
  return { name, words: new Set(name.split(' ')), stem };
});
const aliases = normalised(tables.aliases);
const exact = normalised(tables.exact);

const isWithin = (some: Set<string>, all: Set<string>) => [...some].every((word) => all.has(word));

/** The species a name means: the whole name, a key inside it, or it inside a key. */
function speciesFor(name: string): string | undefined {
  if (!name) return undefined;
  const same = keys.find((key) => key.name === name);
  if (same) return same.stem;
  const words = new Set(name.split(' '));
  const contained = keys.filter((key) => isWithin(key.words, words));
  if (contained.length) {
    return contained.reduce((best, key) => {
      const more = key.words.size - best.words.size || key.name.length - best.name.length;
      return more > 0 ? key : best;
    }).stem;
  }
  const around = keys.filter((key) => isWithin(words, key.words));
  if (!around.length) return undefined;
  return around.reduce((best, key) => (key.words.size < best.words.size ? key : best)).stem;
}

/** The table and row of a plant, as `species/carrot` or `categories/herb`. */
export function spriteOf(objectType: string, species: string, category: string | null): string {
  const name = normalise(species);
  const alias = aliases.get(name);
  if (alias) return `categories/${alias}`;
  const stem = exact.get(name) ?? speciesFor(name);
  if (stem) return `species/${stem}`;
  const fallback = tables.defaults[objectType] ?? tables.defaults.PERENNIAL ?? '';
  return `categories/${tables.categories[category ?? ''] ?? tables.categories[fallback] ?? ''}`;
}

export function lookOf(raw: RawObject, plant: Plant): Look {
  const species = typeof raw.plant_species === 'string' ? raw.plant_species : '';
  const category = typeof raw.plant_category === 'string' ? raw.plant_category : null;
  const [group, stem = ''] = spriteOf(plant.objectType, species, category).split('/');
  const look = (group === 'species' ? tables.species : tables.groups)[stem];
  if (!look) throw new Error(`no look for ${stem}`); // a test walks through every name
  return look;
}

// --- which season: desktop core/phenology.py -----------------------------------------

/** All 0..1. */
export interface Season {
  leaves: number;
  autumn: number;
  bloom: number;
  ripe: number;
}

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const DAY_MS = 86_400_000;
const daysBetween = (from: IsoDate, to: IsoDate) => (Date.parse(to) - Date.parse(from)) / DAY_MS;
const wrap = (month: number) => ((month + 11) % 12) + 1;
const MONTH = 365.25 / 12;

/** 1 inside a run of months, opening and closing over `ramp` days at its ends. */
function monthWeight(months: number[], month: number, day: number, ramp: number): number {
  if (!months.includes(month)) return 0;
  if (months.length >= 12) return 1;
  let [before, after] = [0, 0];
  while (months.includes(wrap(month - 1 - before))) before += 1;
  while (months.includes(wrap(month + 1 + after))) after += 1;
  const opening = smooth(0, ramp, before * MONTH + day - 0.5);
  return opening * smooth(0, ramp, after * MONTH + 30 - day + 0.5);
}

/** How far a tender plant may flower between the last frost and the first. */
function frostRamp(plan: PlanModel, day: IsoDate): number {
  const year = isoYear(day);
  const start = parseFrost(plan.lastFrost, year);
  const end = parseFrost(plan.firstFrost, year);
  if (!start || !end) return 1;
  const isOver = start > end; // a season over New Year, in the south
  if (isOver ? day < start && day > end : day < start || day > end) return 0;
  const sinceYear = isOver && day < start ? year - 1 : year;
  const untilYear = isOver && day > end ? year + 1 : year;
  const since = daysBetween(parseFrost(plan.lastFrost, sinceYear) ?? start, day);
  const until = daysBetween(day, parseFrost(plan.firstFrost, untilYear) ?? end);
  return smooth(0, 10, since + 0.5) * smooth(0, 10, until + 0.5);
}

/** Own bloom periods: each opens and fades, over a third of its length at most. */
function periodBloom(periods: Period[], day: IsoDate): number {
  const [now] = timesBetween(periods, day, day);
  if (!now) return 0;
  const ramp = Math.min(10, (daysBetween(now.start, now.end) + 1) / 3);
  const blooms = (other: IsoDate) => timesBetween(periods, other, other).length > 0;
  // Periods that meet are one bloom.
  const opened = blooms(addDays(now.start, -1)) ? 1 : smooth(0, ramp, daysBetween(now.start, day) + 0.5);
  const closing = blooms(addDays(now.end, 1)) ? 1 : smooth(0, ramp, daysBetween(day, now.end) + 0.5);
  return opened * closing;
}

/** How far the leaves are out that wait for an own bloom in spring; 1 when nothing holds them. */
function unfoldedAfter(periods: Period[], day: IsoDate, isSouth: boolean): number {
  const first = isSouth ? 7 : 1;
  const year = Number(day.slice(5, 7)) >= first ? isoYear(day) : isoYear(day) - 1;
  const begins = monthStart(year, first);
  const spring = timesBetween(periods, begins, addDays(begins, 182)).find(({ start }) => start >= begins);
  if (!spring || day > spring.end) return 1;
  return smooth(0.75, 1, daysBetween(spring.start, day) / Math.max(daysBetween(spring.start, spring.end), 1));
}

const RIPENS_FROM = 0.55;

const ripeBy = (day: IsoDate, start: IsoDate, end: IsoDate): number =>
  RIPENS_FROM + ((1 - RIPENS_FROM) * daysBetween(start, day)) / Math.max(daysBetween(start, end), 1);

function ripeness(look: Look, plant: Plant, plan: PlanModel, day: IsoDate, month: number): number {
  if (plant.harvest) {
    const [now] = timesBetween(plant.harvest, day, day);
    return now ? ripeBy(day, now.start, now.end) : 0;
  }
  const own = plant.calendar;
  const isOwn = own !== null && own.harvest_start !== null && own.harvest_end !== null;
  const fromFirst = own?.anchor === 'first_frost';
  const weeks = isOwn ? [own.harvest_start ?? 0, own.harvest_end ?? 0] : fromFirst ? null : look.weeks;
  const frost = fromFirst ? plan.firstFrost : plan.lastFrost;
  const isInMonths = look.fruiting?.includes(month) ?? false;
  if (weeks && frost) {
    // A perennial's fruit ripens in its own months only.
    if (!look.weeks && look.fruiting && !isInMonths) return 0;
    const [from = 0, to = 0] = weeks;
    if (from > to) return 0;
    const year = isoYear(day);
    const back = Math.ceil(to / 52) + 1;
    for (let y = year - back; y <= year + 1; y += 1) {
      const base = parseFrost(frost, y);
      if (!base) continue;
      const [start, end] = [addDays(base, from * 7), addDays(base, to * 7)];
      if (day < start || day > end) continue;
      return ripeBy(day, start, end);
    }
    return 0;
  }
  if (weeks && fromFirst) return 0;
  if (!isInMonths || !look.fruiting) return 0;
  if (!weeks && plan.lastFrost && plan.firstFrost && !frostRamp(plan, day)) return 0;
  const months = look.fruiting;
  const progress = (months.indexOf(month) + (Number(day.slice(8)) - 1) / 30) / months.length;
  return RIPENS_FROM + (1 - RIPENS_FROM) * progress;
}

export function seasonOf(look: Look, plant: Plant, plan: PlanModel, day: IsoDate): Season {
  const isSouth = (plan.latitude ?? 52) < 0;
  const dayOfMonth = Number(day.slice(8));
  const month = wrap(Number(day.slice(5, 7)) + (isSouth ? 6 : 0));
  const date = daysBetween(`${isoYear(day)}-01-01`, day);
  const dayOfYear = isSouth ? (date + 182.5) % 365 : date;

  let leaves = 1;
  let autumn = 0;
  if (look.leaves) leaves = monthWeight(look.leaves, month, dayOfMonth, 14);
  else if (look.autumn) {
    if ([12, 1, 2].includes(month)) leaves = 0;
    else if (dayOfYear < 115) leaves = smooth(60, 115, dayOfYear);
    else leaves = 1 - smooth(285, 334, dayOfYear);
    if (month >= 9 && month <= 11) autumn = smooth(258, 295, dayOfYear);
    // Blossom first, leaves later: a cherry in April is white and not green.
    if (look.early && plant.bloom) {
      leaves = Math.min(leaves, look.early + (1 - look.early) * unfoldedAfter(plant.bloom, day, isSouth));
    } else if (look.early && look.bloom) {
      const at = look.bloom.indexOf(month);
      const progress = (at + (dayOfMonth - 1) / 30) / look.bloom.length;
      const unfolded = at < 0 ? 0 : smooth(0.75, 1, progress);
      if (at >= 0 || month < (look.bloom[0] ?? 0)) {
        leaves = Math.min(leaves, look.early + (1 - look.early) * unfolded);
      }
    }
  }
  let bloom = look.bloom ? monthWeight(look.bloom, month, dayOfMonth, 10) : 0;
  if (!look.hardy) bloom = Math.min(bloom, frostRamp(plan, day));
  if (plant.bloom) bloom = periodBloom(plant.bloom, day);
  return { leaves, autumn, bloom, ripe: ripeness(look, plant, plan, day, month) };
}
