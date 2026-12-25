/**
 * Brings the changes of this device into the shared file and the file back to the device.
 *
 * Drive has no "write only if nobody else did": the last upload wins. So nothing here
 * trusts an upload. Every round reads what the cloud holds now, works out what it should
 * hold, and writes only when the two differ; the next round checks the result. The
 * revision list tells whether an upload has overwritten somebody, and what.
 */
import { parseLossless, stringifyLossless, JNumber, type JNode, type JObject } from '../core/lossless';
import { PlanFormatError } from '../core/plan';
import type { HarvestEntry, HarvestOp, OpResult } from '../core/types';
import type { StoredPlan, WrittenEntry } from '../store/db';
import { DriveError, type DriveClient, type DriveFile, type DriveRevision } from './drive';

export type ApplyOps = (
  text: string,
  ops: HarvestOp[],
  now: Date,
  options?: { force?: ReadonlySet<string> },
) => { text: string; results: OpResult[] };

export type SyncDrive = Pick<
  DriveClient,
  'getMeta' | 'download' | 'listRevisions' | 'downloadRevision' | 'update'
>;

export interface SyncInput {
  drive: SyncDrive;
  stored: StoredPlan;
  applyOps: ApplyOps;
  now: () => Date;
  /** Ids of operations the user wants to go through despite a conflict. */
  force?: ReadonlySet<string>;
  sleep?: (ms: number) => Promise<void>;
}

export interface SyncOutcome {
  status:
    | 'ok'
    /** Others keep writing, or Google is overloaded. */
    | 'busy'
    | 'offline'
    | 'auth'
    /** No right to write, or the file is from a newer desktop version. */
    | 'read-only'
    /** Deleted, in the trash, or not open to this app: pick it again. */
    | 'gone';
  /** Last content known to be in the cloud, WITHOUT `ops`. Store it together with `base`. */
  text: string;
  base: DriveFile | null;
  /** Still not in the cloud; the conflicts are among them. */
  ops: HarvestOp[];
  conflicts: { op: HarvestOp; current: HarvestEntry | null }[];
  /** The ledger for `findMissing`. */
  written: WrittenEntry[];
  /** False: the entries are in the file, but whether the upload hit somebody is unknown. */
  verified: boolean;
  lastChangedBy: string | null;
}

interface Version {
  file: DriveFile;
  text: string;
}
/** One upload of this device that is in the file's history. */
interface Upload {
  base: Version;
  revisionId: string;
}
/** An upload whose answer never came, or one of an earlier run: look for it. */
interface Suspect {
  base: Version;
  isOurs: (text: string) => boolean;
}
/** Somebody's version that an upload of ours has replaced unseen: puts it back into a text. */
type Repair = (text: string) => string;

const ROUNDS = 6;
/** With somebody else's work still to be put back, giving up is the last resort. */
const REPAIR_ROUNDS = 20;
/** Versions to look through for an upload whose answer is missing. */
const SEARCH_LIMIT = 20;
/** Versions before our base that show which of two values is the older one. */
const OLDER_LIMIT = 5;
const LEDGER_LIMIT = 200;
const LEDGER_DAYS = 120;

const STATUS: Partial<Record<DriveError['kind'], SyncOutcome['status']>> = {
  auth: 'auth',
  forbidden: 'read-only',
  notFound: 'gone',
  offline: 'offline',
  rate: 'busy',
  server: 'busy',
};

/**
 * Throws only for a file that is no plan (`PlanFormatError`, `DriveError` 'corrupt') and
 * for mistakes in this app. The stored plan stays as it is then, and so does the cloud.
 */
export async function syncPlan(input: SyncInput): Promise<SyncOutcome> {
  const { stored, now } = input;
  const outcome = (
    status: SyncOutcome['status'],
    { file, text }: { file: DriveFile | null; text: string },
    rest: Partial<SyncOutcome> = {},
  ): SyncOutcome => ({
    status,
    text,
    base: file,
    ops: stored.ops,
    conflicts: [],
    written: stored.written,
    verified: true,
    lastChangedBy: file?.lastModifiedBy ?? null,
    ...rest,
  });
  try {
    const { head, results, verified, readOnly } = await exchange(input);
    if (readOnly) return outcome('read-only', head);
    const current = new Map(
      results.filter((r) => r.outcome === 'conflict').map((r) => [r.opId, r.current ?? null]),
    );
    const open = stored.ops.filter((op) => current.has(op.opId));
    const confirmed = stored.ops.filter((op) => !current.has(op.opId));
    return outcome('ok', head, {
      ops: open,
      conflicts: open.map((op) => ({ op, current: current.get(op.opId) ?? null })),
      written: remember(stored.written, confirmed, head.text, now()),
      verified,
    });
  } catch (error) {
    const status = error instanceof DriveError && STATUS[error.kind];
    if (!status) throw error;
    // `base` stays where it was, even if something was uploaded: the next run finds the
    // upload behind it in the revision list and finishes the check.
    return outcome(status, { file: stored.base, text: stored.baseText });
  }
}

interface Exchange {
  head: Version;
  results: OpResult[];
  verified: boolean;
  readOnly: boolean;
}

async function exchange(input: SyncInput): Promise<Exchange> {
  const { stored, applyOps, now, force = new Set(), sleep = pause } = input;
  const id = stored.base?.id ?? stored.key.replace(/^drive:/, '');
  const cloud = new CloudFile(input.drive, id, sleep);
  const known = stored.base && { file: stored.base, text: stored.baseText };
  if (known) cloud.keep(known.file, known.text);

  let upload: Upload | null = null;
  let suspect: Suspect | null = null;
  let verified = true;

  for (let round = 1; ; round++) {
    // Two devices that repair each other's work in step would never get apart.
    if (round > 2) await sleep(Math.min(round, ROUNDS) * (200 + Math.random() * 400));

    let repair: Repair | null = null;
    let untraced = false;
    if (upload || suspect) {
      const revisions = await cloud.revisions(upload?.revisionId);
      if (suspect) {
        const found = await findUpload(cloud, revisions, suspect);
        if (found) upload = found;
        else untraced = true;
        suspect = null;
      }
      if (upload) {
        const checked = await findLoss(cloud, revisions, upload);
        if (checked === 'unknown') verified = false;
        else repair = checked;
      }
    }

    // The last request before a possible upload is a look at the head.
    const head = await cloud.head();
    if (!head.file.canEdit) return { head, results: [], verified, readOnly: true };
    let next: ReturnType<ApplyOps>;
    try {
      const text = repair ? repair(head.text) : head.text;
      next = applyOps(text, stored.ops, now(), { force });
    } catch (error) {
      if (!(error instanceof PlanFormatError) || error.message !== 'newer-version') throw error;
      return { head, results: [], verified, readOnly: true };
    }

    if (round === 1 && known && stored.ops.length && head.text !== known.text) {
      const isOurs = findLanded(applyOps, known.text, stored.ops, now());
      if (isOurs(head.text)) {
        suspect = { base: known, isOurs }; // an earlier run ended between upload and check
        continue;
      }
    }

    if (next.text === head.text) {
      return { head, results: next.results, verified: verified && !untraced, readOnly: false };
    }
    if (round >= (repair ? REPAIR_ROUNDS : ROUNDS)) throw new DriveError('rate', 'too many rounds');

    const { text } = next;
    try {
      const file = await cloud.drive.update(id, text);
      if (file.headRevisionId) {
        cloud.keep(file, text);
        upload = { base: head, revisionId: file.headRevisionId };
        continue;
      }
    } catch (error) {
      if (!(error instanceof DriveError) || !/^(offline|server|rate)$/.test(error.kind)) throw error;
      await sleep(1000 * round);
    }
    suspect = { base: head, isOurs: (other) => other === text };
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// -- the file and its history --------------------------------------------------------

/** Reads one file and downloads no content twice. */
class CloudFile {
  private readonly texts = new Map<string, string>();

  constructor(
    readonly drive: SyncDrive,
    private readonly id: string,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  keep(version: DriveFile | DriveRevision, text: string): void {
    const key = contentKey(version);
    if (key) this.texts.set(key, text);
  }

  /** The newest version: metadata and content that belong together. */
  async head(): Promise<Version> {
    let file = await this.meta();
    for (let attempt = 0; attempt < REPAIR_ROUNDS; attempt++) {
      const known = this.texts.get(contentKey(file) ?? '');
      if (known !== undefined) return { file, text: known };
      const text = await this.drive.download(this.id);
      const after = await this.meta();
      if (sameRevision(after, file)) {
        this.keep(after, text);
        return { file: after, text };
      }
      file = after;
    }
    throw new DriveError('rate', 'the file keeps changing');
  }

  private async meta(): Promise<DriveFile> {
    const file = await this.drive.getMeta(this.id);
    if (file.trashed) throw new DriveError('notFound', 'trashed');
    return file;
  }

  /** Oldest first; empty when Google does not give the list. */
  async revisions(expected?: string): Promise<DriveRevision[]> {
    try {
      for (let attempt = 1; ; attempt++) {
        const revisions = await this.drive.listRevisions(this.id);
        // The list may trail behind the upload.
        if (!expected || attempt === 3 || revisions.some((r) => r.id === expected)) return revisions;
        await this.sleep(1000 * attempt);
      }
    } catch (error) {
      if (error instanceof DriveError && !/^(offline|auth)$/.test(error.kind)) return [];
      throw error;
    }
  }

  /** Null for a version that cannot be read (any more). */
  async textOf(revision: DriveRevision): Promise<string | null> {
    const known = this.texts.get(contentKey(revision) ?? '');
    if (known !== undefined) return known;
    try {
      const text = await this.drive.downloadRevision(this.id, revision.id);
      JSON.parse(text);
      this.keep(revision, text);
      return text;
    } catch (error) {
      const unreadable =
        error instanceof SyntaxError ||
        (error instanceof DriveError && /^(forbidden|notFound|corrupt)$/.test(error.kind));
      if (unreadable) return null;
      throw error;
    }
  }
}

/** By id, not by content: the old content may be back, with another one in between. */
const sameRevision = (a: DriveFile, b: DriveFile): boolean =>
  a.headRevisionId ? a.headRevisionId === b.headRevisionId : a.modifiedTime === b.modifiedTime;

const contentKey = (version: DriveFile | DriveRevision): string | null =>
  version.md5Checksum ?? ('headRevisionId' in version ? version.headRevisionId : version.id);

const indexOfBase = (revisions: DriveRevision[], { file }: Version): number =>
  revisions.findLastIndex(
    (r) => r.id === file.headRevisionId || contentKey(r) === contentKey(file),
  );

/** Newest first: our upload is the oldest version of the unbroken row that has our changes. */
async function findUpload(
  cloud: CloudFile,
  revisions: DriveRevision[],
  { base, isOurs }: Suspect,
): Promise<Upload | null> {
  const from = indexOfBase(revisions, base);
  if (from < 0) return null;
  let found: Upload | null = null;
  for (const revision of revisions.slice(from + 1).slice(-SEARCH_LIMIT).reverse()) {
    const text = await cloud.textOf(revision);
    if (text !== null && isOurs(text)) found = { base, revisionId: revision.id };
    else if (found) return found;
  }
  return revisions.length - from - 1 > SEARCH_LIMIT ? null : found;
}

/**
 * The version directly before our upload must be the one we started from. Anything in
 * between was written after our last look; the newest of it is what we have replaced.
 */
async function findLoss(
  cloud: CloudFile,
  revisions: DriveRevision[],
  { base, revisionId }: Upload,
): Promise<Repair | null | 'unknown'> {
  const at = revisions.findIndex((r) => r.id === revisionId);
  const from = at < 0 ? -1 : indexOfBase(revisions.slice(0, at), base);
  if (from < 0) return 'unknown';
  const foreign = revisions.slice(from + 1, at).at(-1);
  if (!foreign) return null;
  const theirs = await cloud.textOf(foreign);
  if (theirs === null) return 'unknown';
  const older = await Promise.all(
    revisions.slice(Math.max(0, from - OLDER_LIMIT), from).map((r) => cloud.textOf(r)),
  );
  const history = [...older.filter((version) => version !== null), base.text];
  return (current) => putBack(history, theirs, current);
}

/** True for a text that contains one of our changes, unless `before` had it already. */
function findLanded(applyOps: ApplyOps, before: string, ops: HarvestOp[], now: Date) {
  const done = (text: string): string[] => {
    try {
      return applyOps(text, ops, now)
        .results.filter((r) => r.outcome === 'already')
        .map((r) => r.opId);
    } catch (error) {
      if (error instanceof PlanFormatError) return []; // somebody's broken version
      throw error;
    }
  };
  const old = new Set(done(before));
  return (text: string): boolean => done(text).some((opId) => !old.has(opId));
}

// -- merging -----------------------------------------------------------------------

/**
 * Puts what `theirs` has into `ours`; the last version of `history` is where ours began.
 * All that is missing in ours comes back, even if somebody deleted it: they may as well
 * never have seen it. A changed value comes back when ours did not change it, too, unless
 * it is only an older one that theirs still had: then theirs did not know our beginning.
 * Returns `ours` itself when there is nothing to change.
 */
export function putBack(history: string[], theirs: string, ours: string): string {
  const mine = parseLossless(ours);
  const merged = merge(history.map(parseLossless), parseLossless(theirs), mine);
  return same(merged, mine) ? ours : stringifyLossless(merged);
}

function merge(history: (JNode | undefined)[], theirs: JNode, ours: JNode): JNode {
  const [theirParts, ourParts] = [partsOf(theirs), partsOf(ours)];
  if (!theirParts || !ourParts) {
    const age = (value: JNode) => history.findIndex((version) => same(version, value));
    if (age(ours) < 0) return ours;
    const newer = age(theirs) < 0 || (same(ours, history.at(-1)) && age(theirs) > age(ours));
    return newer ? theirs : ours;
  }
  const past = history.map(partsOf);
  const merged = new Map(ourParts);
  for (const [key, item] of theirParts) {
    const own = ourParts.get(key);
    const before = past.map((version) => version?.get(key));
    merged.set(key, own === undefined ? item : merge(before, item, own));
  }
  return Array.isArray(ours) ? [...merged.values()] : merged;
}

/** The parts of an object by key, or of a list by the id its items have. */
function partsOf(node: JNode | undefined): JObject | null {
  if (node instanceof Map) return node;
  if (!Array.isArray(node)) return null;
  const items: JObject = new Map();
  for (const item of node) {
    const id = item instanceof Map ? (item.get('item_id') ?? item.get('id')) : null;
    if (typeof id !== 'string' || items.has(id)) return null;
    items.set(id, item);
  }
  return items;
}

function same(a: JNode | undefined, b: JNode | undefined): boolean {
  if (a === b) return true;
  if (a instanceof JNumber) return b instanceof JNumber && Number(a.lexeme) === Number(b.lexeme);
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]));
  }
  if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
  for (const [key, item] of a) if (!b.has(key) || !same(item, b.get(key))) return false;
  return true;
}

// -- the ledger --------------------------------------------------------------------

/**
 * The desktop does not notice changes from outside: a plan that was open there while a
 * phone saved goes back without the phone's entry at the next save. So this device keeps
 * what it has put into the file, and `findMissing` compares.
 */
function remember(
  written: WrittenEntry[],
  confirmed: HarvestOp[],
  text: string,
  now: Date,
): WrittenEntry[] {
  const ledger = new Map(written.map((item) => [item.op.entry.id, item]));
  const at = now.toISOString();
  for (const op of confirmed) {
    const id = op.type === 'delete' ? op.base.id : op.entry.id;
    const before = ledger.get(id)?.op;
    ledger.delete(id); // and to the end again, if it stays
    if (op.type === 'add') ledger.set(id, { op, at });
    if (op.type === 'edit') {
      const { opId, targetId, entry, noteText } = op;
      const { speciesKey, speciesName } = before ?? speciesIn(text, targetId);
      const add = { type: 'add', opId, targetId, speciesKey, speciesName, entry, noteText } as const;
      ledger.set(id, { op: add, at });
    }
  }
  const oldest = new Date(now.getTime() - LEDGER_DAYS * 86_400_000).toISOString();
  return [...ledger.values()].filter((item) => item.at >= oldest).slice(-LEDGER_LIMIT);
}

function speciesIn(text: string, targetId: string): { speciesKey: string; speciesName: string } {
  const history = (
    JSON.parse(text) as { harvest_logs?: Record<string, Record<string, unknown> | undefined> }
  ).harvest_logs?.[targetId];
  return {
    speciesKey: String(history?.species_key ?? ''),
    speciesName: String(history?.species_name ?? ''),
  };
}

/** Entries of this device that were in the file and are not any more, ready to enter again. */
export function findMissing(
  written: WrittenEntry[],
  harvestIds: ReadonlySet<string>,
): WrittenEntry['op'][] {
  return written.map((item) => item.op).filter((op) => !harvestIds.has(op.entry.id));
}
