/**
 * Brings the changes of this device into the shared file and the file back to the device.
 *
 * Drive has no "write only if nobody else did": the last upload wins. So nothing here
 * trusts an upload. Every round reads what the cloud holds now, works out what it should
 * hold, and writes only when the two differ; the next round checks the result. The
 * revision list tells whether an upload has replaced somebody's save.
 */
import { adoptEntries, applyOps, desktopSave } from '../core/harvest';
import { isDict, parsePlan, PlanFormatError } from '../core/plan';
import type { HarvestOp } from '../core/types';
import type { StoredPlan, Upload } from '../store/db';
import { DriveError, type DriveClient, type DriveFile, type DriveRevision } from './drive';

export type SyncDrive = Pick<
  DriveClient,
  'getMeta' | 'download' | 'listRevisions' | 'downloadRevision' | 'update'
>;

export interface SyncInput {
  drive: SyncDrive;
  stored: Pick<StoredPlan, 'key' | 'base' | 'baseText' | 'ops' | 'uploads'>;
  now: () => Date;
  /** Must have stored it when it resolves: the app may be closed during the upload. */
  saveUpload: (upload: Upload) => Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
}

/** What a run has found out about uploads. It counts also when the run fails later. */
interface Checks {
  /** Ids of the uploads that need no further look. */
  checked: string[];
  /** The others: any of them may have replaced a save. */
  unchecked: Upload[];
  /** An upload has replaced a desktop save, and it cannot be put back. */
  hasReplaced: boolean;
}

export interface SyncOutcome extends Checks {
  status:
    | 'ok'
    /** Others keep writing, or Google is overloaded. */
    | 'busy'
    | 'offline'
    | 'auth'
    /** No right to write. */
    | 'read-only'
    /** The file is from a newer desktop version. */
    | 'newer'
    /** The owner's Google storage is full. */
    | 'full'
    /** Deleted, in the trash, or not open to this app: pick it again. */
    | 'gone';
  /** The file in the cloud, if it could be read. */
  head: Version | null;
  /** The changes it shows. The others wait, or are in conflict. */
  confirmed: HarvestOp[];
}

export interface Version {
  file: DriveFile;
  text: string;
}

interface History {
  head: Version;
  /** Oldest first; empty when nobody asked or Google does not tell. */
  revisions: DriveRevision[];
  /** They reach up to the head. Without that nothing is proven. */
  isComplete: boolean;
}

const ROUNDS = 10;
/** Uploads without an answer in one run. */
const FAILURES = 3;
/** So many versions after its base an upload whose answer is missing must have arrived. */
const SEARCH_LIMIT = 20;
/** Versions before our base that show in which order the desktop has saved. */
const OLDER_LIMIT = 10;

/**
 * Throws only for a file that is no plan (`PlanFormatError`, `DriveError` 'corrupt') and
 * for mistakes in this app. The stored plan stays as it is then.
 */
export async function syncPlan(input: SyncInput): Promise<SyncOutcome> {
  // Uploads of an earlier run that was cut short, or could not check them, come first.
  const unchecked = input.stored.uploads.map((upload) => ({ ...upload }));
  const checks: Checks = { checked: [], unchecked, hasReplaced: false };
  try {
    return { ...(await exchange(input, checks)), ...checks };
  } catch (error) {
    const status = error instanceof DriveError && statusOf(error);
    if (!status) throw error;
    return { status, head: null, confirmed: [], ...checks };
  }
}

function statusOf({ kind, reason }: DriveError): SyncOutcome['status'] | null {
  switch (kind) {
    case 'auth':
    case 'offline':
      return kind;
    case 'forbidden':
      return /quota/i.test(reason) ? 'full' : 'read-only';
    case 'notFound':
      return 'gone';
    case 'rate':
    case 'server':
      return 'busy';
    default:
      return null;
  }
}

async function exchange(
  input: SyncInput,
  checks: Checks,
): Promise<Pick<SyncOutcome, 'status' | 'head' | 'confirmed'>> {
  const { stored, now, saveUpload, sleep = pause } = input;
  const id = stored.base?.id ?? stored.key.replace(/^drive:/, '');
  const cloud = new CloudFile(input.drive, id, sleep);
  if (stored.base) cloud.keep(stored.base, stored.baseText);
  let failures = 0;

  for (let round = 1; ; round++) {
    // Two devices that repair each other's work in step would never get apart.
    if (round > 2) await sleep(Math.min(round, 6) * (200 + Math.random() * 400));

    const { unchecked } = checks;
    const history = await cloud.look(unchecked.length > 0);
    const { head } = history;
    parsePlan(head.text); // throws for anything else: that must not become our copy
    if (!head.file.canEdit) return { status: 'read-only', head, confirmed: [] };

    let { text } = head;
    const results: Check[] = [];
    for (const upload of unchecked) {
      try {
        const result = await putBack(cloud, upload, history, text);
        results.push(result.check);
        text = result.text;
      } catch (error) {
        // An old version did not load. That must not keep new entries from the file.
        if (!(error instanceof DriveError) || error.kind === 'auth') throw error;
        results.push('unknown');
      }
    }
    // Whatever is put back must be seen in the file before anything counts as checked.
    if (history.isComplete && text === head.text) {
      const isKnown = (_: Upload, i: number) => results[i] !== 'unknown';
      checks.checked.push(...unchecked.filter(isKnown).map((upload) => upload.id));
      checks.unchecked = unchecked.filter((upload, i) => !isKnown(upload, i));
      checks.hasReplaced ||= results.includes('replaced');
    }

    let next: ReturnType<typeof applyOps>;
    try {
      next = applyOps(text, stored.ops);
    } catch (error) {
      if (!isNewerPlan(error)) throw error;
      if (text === head.text) return { status: 'newer', head, confirmed: [] };
      next = { text, results: [] }; // a newer desktop's save goes back as it was
    }
    if (next.text === head.text) {
      const conflicts = new Set(
        next.results.filter((result) => result.outcome === 'conflict').map(({ opId }) => opId),
      );
      const confirmed = stored.ops.filter((op) => !conflicts.has(op.opId));
      return { status: 'ok', head, confirmed };
    }
    if (round > ROUNDS) throw new DriveError('rate', 'too many rounds');

    let upload = checks.unchecked.find(
      (u) => u.text === next.text && isSameRevision(u.base, head.file),
    );
    if (!upload) {
      upload = {
        id: crypto.randomUUID(),
        base: head.file,
        save: desktopSave(next.text),
        revisionId: null,
        text: next.text,
        at: now().toISOString(),
      };
      checks.unchecked.push(upload);
      await saveUpload(upload);
    }
    try {
      const file = await cloud.drive.update(id, next.text);
      upload.revisionId = file.headRevisionId;
      if (upload.revisionId) upload.text = null; // a plan can be large
      cloud.keep(file, next.text);
    } catch (error) {
      if (!isTemporary(error)) throw error;
      if (++failures === FAILURES) throw error;
      await sleep(1000 * round);
    }
  }
}

/**
 * `unknown`: nobody can tell whether the upload has replaced somebody's save.
 * `replaced`: it has, and that save is not the newest any more, so it stays out.
 */
type Check = 'ok' | 'unknown' | 'replaced';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isTemporary = (error: unknown): boolean =>
  error instanceof DriveError && /^(offline|server|rate)$/.test(error.kind);
const isNewerPlan = (error: unknown): boolean =>
  error instanceof PlanFormatError && error.message === 'newer-version';

/**
 * The version directly before our upload must be the one it was made from. Anything in
 * between was saved after our last look, and our upload has replaced it. Returns what the
 * file should hold instead of `text`, which is the head or what an earlier check made of it:
 *
 * - The app changes harvest entries only, so every version goes back to one desktop save,
 *   and the newest of these stands as a whole.
 * - New harvest entries of all versions involved are kept.
 *
 * A changed or deleted entry can fall back here; the device that did it finds out through
 * its ledger.
 */
async function putBack(
  cloud: CloudFile,
  upload: Upload,
  history: History,
  text: string,
): Promise<{ text: string; check: Check }> {
  const unknown = { text, check: 'unknown' as const };
  const fine = { text, check: 'ok' as const };
  const { revisions } = history;
  const at = await cloud.find(upload, history);
  if (at === null) return unknown;
  if (at < 0) return fine; // it never arrived
  const from = indexOf(revisions.slice(0, at), upload.base);
  if (from < 0) return unknown;
  const between = revisions.slice(from + 1, at);
  if (!between.length) return fine;

  const texts = await inTurn(revisions.slice(from, at), (r) => cloud.textOf(r));
  const [before, ...others] = texts.filter(isText);
  if (!before || others.length < between.length || !upload.save) return unknown;

  let best = text;
  let check: Check = 'ok';
  if ([text, ...others].some((version) => desktopSave(version) !== upload.save)) {
    // The newest save is the one that turned up last. A phone that was behind can bring an
    // old one back to the end of the list, but never one that nobody has seen. So all later
    // versions are looked at: with a gap, an old save would look like a new one.
    const involved = revisions.filter((_, i) => i !== at && i >= from - OLDER_LIMIT);
    const found = await inTurn(involved, (r) => cloud.saveOf(r));
    if (found.includes(undefined)) return unknown;
    const saves = [...new Set([...found, desktopSave(text)])];
    const newest = saves.at(-1);
    if (desktopSave(text) !== newest) {
      const version = involved[found.lastIndexOf(newest)];
      const newer = version && (await cloud.textOf(version));
      if (!newer) return unknown;
      best = newer;
    }

    const lost = Math.max(...others.map((version) => saves.indexOf(desktopSave(version))));
    // It may have been back for a while, but nobody knows what the desktop had open.
    if (lost > saves.indexOf(upload.save) && newest !== saves[lost]) check = 'replaced';
  }
  try {
    return { text: adoptEntries(best, before, [...others, text]), check };
  } catch (error) {
    if (!(error instanceof PlanFormatError)) throw error;
    return isNewerPlan(error) && best !== text ? { text: best, check } : unknown;
  }
}

/** A few at a time: a history can hold a hundred versions of some megabytes. */
async function inTurn<T, R>(list: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < list.length; i += 4) {
    results.push(...(await Promise.all(list.slice(i, i + 4).map(work))));
  }
  return results;
}

const isText = (text: string | null): text is string => text !== null;

// -- the file and its history --------------------------------------------------------

/** Reads one file and downloads no content twice. */
class CloudFile {
  private readonly texts = new Map<string, string>();
  private readonly saves = new Map<string, string | null>();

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
    for (let attempt = 0; attempt < ROUNDS; attempt++) {
      const known = this.texts.get(contentKey(file) ?? '');
      if (known !== undefined) return { file, text: known };
      const text = await this.drive.download(this.id);
      const after = await this.meta();
      if (isSameRevision(after, file)) {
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

  /** The list may trail behind: waits a little until it contains the head. */
  async look(withHistory: boolean): Promise<History> {
    for (let attempt = 1; ; attempt++) {
      const revisions = withHistory ? await this.revisions() : [];
      const head = await this.head();
      const isComplete = revisions.some((r) => r.id === head.file.headRevisionId);
      if (isComplete || !revisions.length || attempt === 3) return { head, revisions, isComplete };
      await this.sleep(1000 * attempt);
    }
  }

  private async revisions(): Promise<DriveRevision[]> {
    try {
      return await this.drive.listRevisions(this.id);
    } catch (error) {
      if (error instanceof DriveError && error.kind !== 'auth') return [];
      throw error;
    }
  }

  /** Where an upload is in the history; -1: it never arrived; null: nobody can tell yet. */
  async find(upload: Upload, { revisions, isComplete }: History): Promise<number | null> {
    const { base, text, revisionId } = upload;
    if (revisionId) {
      const at = revisions.findIndex((r) => r.id === revisionId);
      return at < 0 ? null : at;
    }
    const from = indexOf(revisions, base);
    if (from < 0) return null;
    const later = revisions.slice(from + 1);
    const size = new TextEncoder().encode(text ?? '').length;
    const texts = await inTurn(later.slice(0, SEARCH_LIMIT), async (r) =>
      r.size === null || r.size === size ? this.textOf(r) : '',
    );
    // The last one: another phone may have written the very same text before us.
    const at = text === null ? -1 : texts.lastIndexOf(text);
    if (!isComplete || !texts.every(isText)) return null;
    return at < 0 ? -1 : from + 1 + at;
  }

  /** Null for a version that cannot be read (any more). */
  async textOf(revision: DriveRevision): Promise<string | null> {
    const known = this.texts.get(contentKey(revision) ?? '');
    if (known !== undefined) return known;
    const text = await this.load(revision);
    if (text !== null) this.keep(revision, text);
    return text;
  }

  /** `desktopSave` of a version, without keeping its text; undefined if unreadable. */
  async saveOf(revision: DriveRevision): Promise<string | null | undefined> {
    const key = contentKey(revision) ?? '';
    const known = this.texts.get(key);
    if (known !== undefined) return desktopSave(known);
    if (this.saves.has(key)) return this.saves.get(key);
    const text = await this.load(revision);
    if (text === null) return undefined;
    const save = desktopSave(text);
    this.saves.set(key, save);
    return save;
  }

  private async load(revision: DriveRevision): Promise<string | null> {
    try {
      const text = await this.drive.downloadRevision(this.id, revision.id);
      return isDict(JSON.parse(text)) ? text : null;
    } catch (error) {
      const isUnreadable =
        error instanceof SyntaxError ||
        (error instanceof DriveError && /^(forbidden|notFound|corrupt|request)$/.test(error.kind));
      if (isUnreadable) return null;
      throw error;
    }
  }
}

/** By id, not by content: the old content may be back, with another one in between. */
const isSameRevision = (a: DriveFile, b: DriveFile): boolean =>
  a.headRevisionId ? a.headRevisionId === b.headRevisionId : a.modifiedTime === b.modifiedTime;

const contentKey = (version: DriveFile | DriveRevision): string | null =>
  version.md5Checksum ?? ('headRevisionId' in version ? version.headRevisionId : version.id);

function indexOf(revisions: DriveRevision[], file: DriveFile): number {
  const byId = revisions.findIndex((r) => r.id === file.headRevisionId);
  return byId < 0 ? revisions.findLastIndex((r) => contentKey(r) === contentKey(file)) : byId;
}
