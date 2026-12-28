/** Shared types. Every module builds on these; keep them free of UI and I/O. */

/** `YYYY-MM-DD`. Compares correctly as a string. */
export type IsoDate = string;
export type Lang = 'de' | 'en';

export type ActivityKind =
  | 'indoor_sow'
  | 'direct_sow'
  | 'prick_out'
  | 'harden_off'
  | 'transplant'
  | 'harvest'
  | 'succession_sow'
  | 'succession_clear';

/** One raw object of the `.ogp` file. Only read what you check. */
export interface RawObject {
  type?: string;
  item_id?: string;
  object_type?: string;
  name?: string;
  layer_id?: string;
  metadata?: Record<string, unknown>;
  children?: RawObject[];
  [key: string]: unknown;
}

/** Week offsets from the species' frost anchor, as stored in the file. */
export interface SpeciesCalendar {
  anchor: 'last_frost' | 'first_frost';
  indoor_sow_start: number | null;
  indoor_sow_end: number | null;
  direct_sow_start: number | null;
  direct_sow_end: number | null;
  transplant_start: number | null;
  transplant_end: number | null;
  harvest_start: number | null;
  harvest_end: number | null;
  prick_out_after_days: number | null;
  harden_off_days: number | null;
}

export interface Plant {
  id: string;
  /** TREE, SHRUB or PERENNIAL (which covers vegetables and annuals too). */
  objectType: string;
  /** The item's own name; empty when the gardener gave none. */
  name: string;
  /** Trees of one name are told apart by a number, from left to right in the plan. */
  number: number | null;
  /** Desktop's canonical key: source_id → scientific → common name, lower case. */
  speciesKey: string;
  commonName: string;
  scientificName: string;
  bedId: string | null;
  edible: boolean;
  /** `null`: the record cannot be read as a species (the desktop skips it, too). */
  calendar: SpeciesCalendar | null;
  /** First day in the ground (inclusive) and removal day (exclusive). */
  planted: IsoDate | null;
  removed: IsoDate | null;
}

/** Anything a plant can stand in: bed, raised bed, container, trellis, pond. */
export interface Bed {
  id: string;
  objectType: string;
  name: string;
  /** Ids of its plants, in file order. */
  plantIds: string[];
}

export interface SuccessionEntry {
  id: string;
  bedId: string;
  speciesKey: string;
  commonName: string;
  start: string;
  end: string;
}

export interface PlanModel {
  version: string;
  /** Set when the file is newer than this app understands: show, never write. */
  readOnly: boolean;
  canvas: { width: number; height: number };
  /** Stored `MM-DD`, or null. */
  lastFrost: string | null;
  firstFrost: string | null;
  latitude: number | null;
  /** File order: bottom to top. Groups are NOT flattened here. */
  objects: RawObject[];
  /** Ids of layers the desktop hides. */
  hiddenLayers: Set<string>;
  /** File order, members of groups included. */
  plants: Plant[];
  beds: Bed[];
  plantById: Map<string, Plant>;
  bedById: Map<string, Bed>;
  succession: SuccessionEntry[];
  /** species_key → step_id → {start, end}. */
  propagationOverrides: Record<string, Record<string, { start?: unknown; end?: unknown }>>;
  /** Raw `harvest_logs` value. */
  harvestLogs: Record<string, unknown>;
  /** Raw `pest_disease_logs` value. */
  pestLogs: Record<string, unknown>;
}

/** One dated thing to do. */
export interface Task {
  /** The desktop's task id. */
  id: string;
  source: 'calendar' | 'propagation' | 'succession';
  kind: ActivityKind;
  speciesKey: string;
  start: IsoDate;
  end: IsoDate;
  /** Only succession tasks carry their bed. */
  bedId: string | null;
  /** Only succession tasks: the name stored in the plan. */
  name?: string;
}

/** One harvest entry as the desktop stores it. */
export interface HarvestEntry {
  id: string;
  date: IsoDate;
  quantity: number;
  /** Stable key: kg g lb oz pcs bunch L, or the gardener's own text. */
  unit: string;
  quality: string;
  notes: string;
  journalNoteId: string | null;
}

/**
 * A harvest change that is replayed onto the newest file text. The app never writes
 * "its" copy of a plan; it repeats these on whatever is in the cloud now.
 */
export type HarvestOp =
  | {
      type: 'add';
      opId: string;
      targetId: string;
      speciesKey: string;
      speciesName: string;
      entry: HarvestEntry;
      noteText: string;
    }
  | {
      type: 'edit';
      opId: string;
      targetId: string;
      entry: HarvestEntry;
      noteText: string;
      /** The entry the user saw when editing: tells a foreign change apart. */
      base: HarvestEntry;
    }
  | { type: 'delete'; opId: string; targetId: string; base: HarvestEntry };

export type OpOutcome =
  /** Written into the text. */
  | 'applied'
  /** The text already says so; nothing changed. */
  | 'already'
  /** Someone else changed or removed the same entry since `base`. */
  | 'conflict';

export interface OpResult {
  opId: string;
  outcome: OpOutcome;
  /** For `conflict`: what the file says now, null when the entry is gone. */
  current?: HarvestEntry | null;
}
