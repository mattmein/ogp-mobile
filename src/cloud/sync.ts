/**
 * Brings the changes of this device into the shared file and the file back to the device.
 *
 * Drive has no "write only if nobody else did": the last upload wins. So nothing here
 * trusts an upload. Every round reads what the cloud holds now, works out what it should
 * hold, and writes only when the two differ; the next round checks the result. The
 * revision list tells whether an upload has replaced somebody's save.
 */
import { adoptEntries, applyOps, desktopSave } from '../core/harvest';
import { PlanFormatError } from '../core/plan';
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
  /** Must have stored them when it resolves: the app may be closed during the upload. */
  saveUploads: (uploads: Upload[]) => Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
}

export interface SyncOutcome {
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
  check: Check;
}

/**
 * `unknown`: nobody can tell whether an upload has replaced somebody's save.
 * `replaced`: it has, and the desktop has saved again since, so it cannot be put back.
 */
type Check = 'ok' | 'unknown' | 'replaced';

export interface Version {
  file: DriveFile;
  text: string;
}

const ROUNDS = 10;
/** Versions after our base in which to look for an upload whose answer is missing. */
const SEARCH_LIMIT = 20;
/** Versions before our base that show in which order the desktop has saved. */
const OLDER_LIMIT = 10;

/**
 * Throws only for a file that is no plan (`PlanFormatError`, `DriveError` 'corrupt') and
 * for mistakes in this app. The stored plan stays as it is then, and so does the cloud.
 */
export async function syncPlan(input: SyncInput): Promise<SyncOutcome> {
  try {
    return await exchange(input);
  } catch (error) {
    const status = error instanceof DriveError && statusOf(error);
    if (!status) throw error;
    return { status, head: null, confirmed: [], check: 'ok' };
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

async function exchange(input: SyncInput): Promise<SyncOutcome> {
  const { stored, saveUploads, sleep = pause } = input;
  const id = stored.base?.id ?? stored.key.replace(/^drive:/, '');
  const cloud = new CloudFile(input.drive, id, sleep);
  if (stored.base) cloud.keep(stored.base, stored.baseText);
  // Those of an earlier run that was cut short are still to be checked.
  const uploads = stored.uploads.map((upload) => ({ ...upload }));

  for (let round = 1; ; round++) {
    // Two devices that repair each other's work in step would never get apart.
    if (round > 2) await sleep(Math.min(round, 6) * (200 + Math.random() * 400));

    const revisions = uploads.length ? await cloud.revisions(uploads.at(-1)?.revisionId) : [];
    // The last request before a possible upload is a look at the head.
    const head = await cloud.head();
    const found = { head, confirmed: [], check: 'ok' as const };
    if (!head.file.canEdit) return { status: 'read-only', ...found };

    const { text, check } = await putBack(cloud, uploads, revisions, head);
    let next: ReturnType<typeof applyOps>;
    try {
      next = applyOps(text, stored.ops);
    } catch (error) {
      if (!isNewerPlan(error)) throw error;
      if (text === head.text) return { status: 'newer', ...found };
      next = { text, results: [] }; // a newer desktop's save goes back as it was
    }
    if (next.text === head.text) {
      const open = new Set(
        next.results.filter((result) => result.outcome === 'conflict').map(({ opId }) => opId),
      );
      const confirmed = stored.ops.filter((op) => !open.has(op.opId));
      return { status: 'ok', head, confirmed, check };
    }
    if (round > ROUNDS) throw new DriveError('rate', 'too many rounds');

    const upload: Upload = { base: head.file, text: next.text, revisionId: null };
    uploads.push(upload);
    await saveUploads([...uploads]);
    try {
      const file = await cloud.drive.update(id, next.text);
      upload.revisionId = file.headRevisionId;
      cloud.keep(file, next.text);
    } catch (error) {
      if (!(error instanceof DriveError) || !/^(offline|server|rate)$/.test(error.kind)) throw error;
      await sleep(1000 * round);
    }
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isNewerPlan = (error: unknown): boolean =>
  error instanceof PlanFormatError && error.message === 'newer-version';

/**
 * The version directly before our upload must be the one it was made from. Anything in
 * between was saved after our last look, and our upload has replaced it. Returns what the
 * file should hold instead of `head`:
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
  uploads: Upload[],
  revisions: DriveRevision[],
  head: Version,
): Promise<{ text: string; check: Check }> {
  const unknown = { text: head.text, check: 'unknown' as const };
  let ours: { upload: Upload; at: number } | null = null;
  let isUntraced = false;
  for (const upload of uploads) {
    const at = await cloud.find(upload, revisions);
    if (at === null) isUntraced = true;
    // The latest one was made with the ones before it in view.
    else if (at > (ours?.at ?? -1)) ours = { upload, at };
  }
  if (!ours) return isUntraced ? unknown : { text: head.text, check: 'ok' };

  const from = indexOf(revisions.slice(0, ours.at), ours.upload.base);
  if (from < 0) return unknown;
  const replaced = revisions.slice(from + 1, ours.at);
  if (!replaced.length) return { text: head.text, check: 'ok' };

  const read = (list: DriveRevision[]) => Promise.all(list.map((r) => cloud.textOf(r)));
  const [before, ...others] = (await read(revisions.slice(from, ours.at))).filter(isText);
  if (!before || others.length < replaced.length) return unknown;

  const own = desktopSave(ours.upload.text);
  if (!own) return unknown;
  let best = head.text;
  let check: Check = 'ok';
  if ([head.text, ...others].some((text) => desktopSave(text) !== own)) {
    const older = await read(revisions.slice(Math.max(0, from - OLDER_LIMIT), from));
    const later = await read(revisions.slice(ours.at + 1));
    const upToOurs = [...older, before, ...others].filter(isText);
    const versions = [...upToOurs, ...later.filter(isText), head.text];
    // The newest save is the one that turned up last. A phone that was behind can bring
    // an old one back to the end of the list, but never one that nobody has seen.
    const saves = [...new Set(versions.map(desktopSave))];
    const newest = saves.at(-1);
    const hasSave = (text: string) => desktopSave(text) === newest;
    best = hasSave(head.text) ? head.text : (versions.findLast(hasSave) ?? head.text);
    const isLater = !upToOurs.some(hasSave);
    const hadNews = others.some((t) => saves.indexOf(desktopSave(t)) > saves.indexOf(own));
    if (isLater && hadNews) check = 'replaced';
  }
  try {
    return { text: adoptEntries(best, before, [...others, head.text]), check };
  } catch (error) {
    if (!(error instanceof PlanFormatError)) throw error;
    return isNewerPlan(error) && best !== head.text ? { text: best, check } : unknown;
  }
}

const isText = (text: string | null): text is string => text !== null;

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

  /** Oldest first; empty when Google does not give the list. */
  async revisions(expected?: string | null): Promise<DriveRevision[]> {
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

  /** Where an upload is in the history; -1: it never arrived; null: nobody can tell. */
  async find({ base, text, revisionId }: Upload, revisions: DriveRevision[]): Promise<number | null> {
    if (revisionId) {
      const at = revisions.findIndex((r) => r.id === revisionId);
      return at < 0 ? null : at;
    }
    const from = indexOf(revisions, base);
    if (from < 0) return null;
    const later = revisions.slice(from + 1);
    const texts = await Promise.all(later.slice(0, SEARCH_LIMIT).map((r) => this.textOf(r)));
    // The last one: another phone may have written the very same text before us.
    const at = texts.lastIndexOf(text);
    if (at >= 0) return from + 1 + at;
    return later.length > SEARCH_LIMIT ? null : -1;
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
      const isUnreadable =
        error instanceof SyntaxError ||
        (error instanceof DriveError && /^(forbidden|notFound|corrupt)$/.test(error.kind));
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
