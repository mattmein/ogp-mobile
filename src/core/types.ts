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
  | 'succession_clear'
  /** Nothing to do: it is only shown. */
  | 'bloom';

/** What a month can hold: work from the calendar, and what the gardener has written down. */
export type WorkKind = ActivityKind | 'own';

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

/** A time that comes every year, as `MM-DD`, both days included; one over New Year ends before it starts. */
export interface Period {
  start: string;
  end: string;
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
  /** What the gardener has written down; may be empty. */
  variety: string;
  bedId: string | null;
  /** Bears fruit or nuts on wood and stands in no bed (core/areas). */
  inOrchard: boolean;
  /** Something can be harvested from it. */
  edible: boolean;
  /** `null`: the record cannot be read as a species (the desktop skips it, too). */
  calendar: SpeciesCalendar | null;
  /** Null: nothing is stated. An own harvest replaces the one counted from the frost; [] is none. */
  bloom: Period[] | null;
  harvest: Period[] | null;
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
  longitude: number | null;
  /** Where north is on the plan, in degrees clockwise from its top. */
  northAngle: number;
  /** File order: bottom to top. Groups are NOT flattened here. */
  objects: RawObject[];
  /** Ids of layers the desktop hides. */
  hiddenLayers: Set<string>;
  /** Ids of layers the desktop does not let anybody change. */
  lockedLayers: Set<string>;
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
  /** Raw `garden_journal_notes` value. */
  journalNotes: Record<string, unknown>;
  /** Raw `manual_tasks` value: the gardener's own tasks. */
  manualTasks: Record<string, unknown>;
  /** Raw `task_states` value, by the task's id. */
  taskStates: Record<string, unknown>;
  /** Ids from `task_completions`, all that old plans know about what is done. */
  taskCompletions: string[];
}

/** One dated thing to do. */
export interface Task {
  /** The desktop's task id. */
  id: string;
  source: 'calendar' | 'propagation' | 'succession' | 'bloom';
  kind: ActivityKind;
  speciesKey: string;
  start: IsoDate;
  end: IsoDate;
  /** Only succession tasks carry their bed. */
  bedId: string | null;
  /** Only the plants of the species that state this period; else those that state none. */
  period?: Period;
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

/** One pest or disease of a plant or bed, as the desktop stores it. */
export interface TroubleEntry {
  id: string;
  date: IsoDate;
  what: 'pest' | 'disease';
  name: string;
  /** Stable key: low, medium or high. */
  severity: string;
  treatment: string;
  notes: string;
  resolved: boolean;
  /** Path beside the plan, `pest_photos/…`. */
  photo: string | null;
}

/** One note of the garden journal. It belongs to a place in the plan, not to a plant. */
export interface NoteEntry {
  id: string;
  date: IsoDate;
  text: string;
  /** Path beside the plan, `journal_photos/…`. */
  photo: string | null;
  /** In the plan's centimetres. */
  x: number;
  y: number;
  /** The pin's own id among the objects; null when it has none. */
  pinId: string | null;
}

/** Something the gardener wants to do, as the desktop stores it. */
export interface OwnTask {
  id: string;
  /** Empty: some day. */
  date: IsoDate | '';
  title: string;
  notes: string;
  bedId: string | null;
}

/** What the plan knows about a task of either kind. A task without one is open. */
export interface Tick {
  /** `tickId` of the task. */
  id: string;
  status: 'open' | 'done' | 'dismissed';
  doneDate: string | null;
  /** The desktop hides the task until then. */
  snoozeUntil: string | null;
}

export type Entry = HarvestEntry | TroubleEntry | NoteEntry | OwnTask | Tick;

/**
 * A change that is replayed onto the newest file text. The app never writes "its" copy of
 * a plan; it repeats these on whatever is in the cloud now.
 */
export type Op = HarvestOp | TroubleOp | NoteOp | OwnTaskOp | TickOp;

/** Harvests came first: a change that still waits on somebody's phone has no `kind`. */
export type HarvestOp = { kind?: undefined; opId: string; targetId: string } & (
  | { type: 'add'; speciesKey: string; speciesName: string; entry: HarvestEntry; noteText: string }
  | {
      type: 'edit';
      entry: HarvestEntry;
      noteText: string;
      /** The entry the user saw when editing: tells a foreign change apart. */
      base: HarvestEntry;
    }
  | { type: 'delete'; base: HarvestEntry }
);
export type TroubleOp = { kind: 'trouble'; opId: string; targetId: string } & Change<TroubleEntry>;
/** Its target is the note itself. */
export type NoteOp = { kind: 'note'; opId: string; targetId: string } & Change<NoteEntry>;
/** Its target is the task itself. */
export type OwnTaskOp = { kind: 'task'; opId: string; targetId: string } & Change<OwnTask>;
/** Its target is the task it is about. The last tick stands: nobody is asked about it. */
export type TickOp = { kind: 'tick'; opId: string; targetId: string } & (
  | { type: 'add'; entry: Tick }
  | { type: 'delete'; base: Tick }
);

type Change<E> =
  | { type: 'add'; entry: E }
  | { type: 'edit'; entry: E; base: E }
  | { type: 'delete'; base: E };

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
  current?: Entry | null;
}
