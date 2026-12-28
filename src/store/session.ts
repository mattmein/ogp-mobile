/** One open plan: what the screen shows, what waits for the cloud, and when to talk to it. */
import { currentToken } from '../cloud/auth';
import { DriveError, type DriveClient } from '../cloud/drive';
import { sendPhotos, splitPath, type Wanted } from '../cloud/photos';
import { statusOf, syncPlan, type SyncOutcome } from '../cloud/sync';
import { allEntries, applyOps, PlanWriteError, recordId } from '../core/changes';
import { storedSpecies } from '../core/harvest';
import { parsePlan } from '../core/plan';
import type { Entry, Op, PlanModel } from '../core/types';
import { StoreError, type PlanDb, type StoredPhoto, type StoredPlan } from './db';
import { findUndone, redo, remember, type Undone } from './ledger';

/** Somebody else changed the entry that a waiting change was made for. */
export interface Conflict {
  /** The last of the waiting changes to this entry. */
  op: Op;
  current: Entry | null;
}

/** `ok` means: the cloud has everything and this is its newest text. */
export type SyncStatus =
  | 'idle'
  | 'syncing'
  | 'ok'
  | 'unverified'
  | 'offline'
  | 'auth'
  | 'read-only'
  | 'newer'
  | 'full'
  | 'device-full'
  | 'gone'
  | 'busy'
  | 'failed';

export interface Snapshot {
  stored: StoredPlan;
  plan: PlanModel;
  status: SyncStatus;
  conflicts: Conflict[];
  /** Own changes that were in the file once and are not any more. */
  undone: Undone[];
  changedBy: string | null;
  /** The folder in Drive that somebody has to pick before photos can go there. */
  wanted: Wanted | null;
}

export interface SessionDeps {
  db: PlanDb;
  drive: DriveClient;
  hasToken?: () => boolean;
  now?: () => Date;
}

/** Takes over what a sync has found out. Changes made meanwhile, here or in another tab, stay. */
export function afterSync(current: StoredPlan, outcome: SyncOutcome, now: Date): StoredPlan {
  const { status, head, confirmed, checked, unchecked, hasReplaced } = outcome;
  // One that is not stored any more was checked by another run: it stays out.
  const uploads = current.uploads
    .filter(({ id }) => !checked.includes(id))
    .map((upload) => unchecked.find(({ id }) => id === upload.id) ?? upload);
  const known = { ...current, uploads, replacedSave: current.replacedSave || hasReplaced };
  if (!head) return known;
  const seen = { ...known, name: head.file.name, baseText: head.text, base: head.file };
  if (status !== 'ok') return seen;
  const done = new Set(confirmed.map((op) => op.opId));
  return {
    ...seen,
    ops: current.ops.filter((op) => !done.has(op.opId)),
    written: remember(current.written, confirmed, head.text, now),
    // Only a run that went through may give up: another could be in the middle of a repair.
    uploads: uploads.filter(({ at }) => now.getTime() - Date.parse(at) < CHECK_FOR_MS),
  };
}

/** What Google has not told by then, it will not tell any more. */
const CHECK_FOR_MS = 7 * 86_400_000;

/** One sync per plan at a time, in all tabs. A tab that sleeps with the lock must not stop it. */
async function exclusively<R>(key: string, run: () => Promise<R>): Promise<R> {
  let hasLock = false;
  const signal = AbortSignal.timeout(20_000);
  try {
    return await navigator.locks.request(`ogp-mobile:${key}`, { signal }, () => {
      hasLock = true;
      return run();
    });
  } catch (error) {
    if (hasLock) throw error;
    return run();
  }
}

export class PlanSession {
  private snapshot: Snapshot;
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private wanted: Wanted | null = null;

  private constructor(
    private readonly deps: SessionDeps,
    stored: StoredPlan,
  ) {
    this.snapshot = this.derive(stored, 'idle', null);
  }

  /** Throws `PlanFormatError` when the stored text is no plan. */
  static async open(key: string, deps: SessionDeps): Promise<PlanSession | null> {
    const stored = await deps.db.get(key);
    if (!stored) return null;
    const openedAt = (deps.now?.() ?? new Date()).toISOString();
    return new PlanSession(deps, await deps.db.update(key, (now) => ({ ...now, openedAt })));
  }

  get = (): Snapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private get now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private replay(stored: StoredPlan): ReturnType<typeof applyOps> {
    try {
      return applyOps(stored.baseText, stored.ops);
    } catch (error) {
      // Somebody saved the plan with a newer desktop: show it, and let the entries wait.
      if (error instanceof PlanWriteError) return { text: stored.baseText, results: [] };
      throw error;
    }
  }

  private derive(stored: StoredPlan, status: SyncStatus, changedBy: string | null): Snapshot {
    const { text, results } = this.replay(stored);
    const plan = parsePlan(text);
    const conflicts = new Map<string, Conflict>();
    for (const { opId, outcome, current } of results) {
      const op = stored.ops.find((o) => o.opId === opId);
      if (op && outcome === 'conflict') conflicts.set(recordId(op), { op, current: current ?? null });
    }
    return {
      stored,
      plan,
      status,
      conflicts: [...conflicts.values()],
      undone: findUndone(
        stored.written,
        allEntries(plan),
        new Set(stored.ops.map(recordId)),
      ),
      changedBy,
      wanted: stored.photos?.length ? this.wanted : null,
    };
  }

  private show(stored: StoredPlan, status = this.snapshot.status, by = this.snapshot.changedBy) {
    this.snapshot = this.derive(stored, status, by);
    for (const listener of this.listeners) listener();
  }

  private async change(fn: (stored: StoredPlan) => StoredPlan, photo?: StoredPhoto): Promise<void> {
    this.show(await this.deps.db.update(this.snapshot.stored.key, fn, photo));
  }

  /**
   * Safe on this device when it resolves; the cloud follows on its own. `photo` is a new
   * picture that the entry names. Plans outside Drive have no place for one.
   */
  async record(op: Op, photo?: StoredPhoto): Promise<void> {
    await this.change(
      (stored) =>
        stored.source === 'local'
          ? { ...stored, baseText: applyOps(stored.baseText, [op]).text, unsaved: true }
          : {
              ...stored,
              ops: [...stored.ops, op],
              ...(photo ? { photos: [...(stored.photos ?? []), photo.path] } : {}),
            },
      photo,
    );
    void this.sync();
  }

  /**
   * The picture of an entry: from this device, else from Drive. Null: this app cannot see
   * it, because the desktop or another account has put it there. Throws `DriveError`.
   */
  async photo(path: string): Promise<Blob | null> {
    const { db, drive } = this.deps;
    const { key, source } = this.snapshot.stored;
    const target = splitPath(path);
    if (!target) return null;
    const known = await db.photo(key, path);
    if (known) return new Blob([known]);
    if (source === 'local') return null;
    const [file] = (await drive.findByName(target.name)).filter((item) => !item.isFolder);
    if (!file) return null;
    const bytes = await drive.downloadBytes(file.id);
    // A look at a photo must not fail because the device is full.
    await db.cachePhoto(key, { path, bytes }, this.now).catch((error) => console.error(error));
    return new Blob([bytes]);
  }

  /**
   * Somebody has picked a folder for photos; null: there is none yet, make it. Says no to a
   * folder that the desktop would not look into, and to one that this account cannot write to.
   */
  async useFolder(wanted: Wanted, folder: { id: string; name: string } | null): Promise<'ok' | 'wrong' | 'closed'> {
    const parents = this.snapshot.stored.base?.parents ?? [];
    const isWrong =
      wanted === 'garden' ? folder && parents.length && !parents.includes(folder.id) : folder && folder.name !== wanted;
    if (isWrong) return 'wrong';
    this.wanted = null;
    await this.change((stored) => ({ ...stored, folders: { ...stored.folders, [wanted]: folder?.id ?? '' } }));
    await this.sync();
    return this.snapshot.wanted === wanted ? 'closed' : 'ok';
  }

  /** The user decided a conflict: put the own change on top of the other, or drop it. */
  async resolve({ op, current }: Conflict, choice: 'mine' | 'theirs'): Promise<void> {
    const mine: Op[] = [];
    if (choice === 'mine') {
      if (current) mine.push({ ...op, base: current } as Op);
      else if (op.type !== 'delete') {
        const species = op.kind ? {} : storedSpecies(this.snapshot.plan, op.targetId);
        mine.push({ ...op, ...species, type: 'add' } as Op);
      }
    }
    await this.change((stored) => ({
      ...stored,
      ops: [...stored.ops.filter((o) => recordId(o) !== recordId(op)), ...mine],
      // Their change is accepted: do not ask about it a second time.
      written: mine.length ? stored.written : stored.written.filter(({ id }) => id !== recordId(op)),
    }));
    void this.sync();
  }

  /** A change the desktop has overwritten: make it again, or accept that it is gone. */
  async settle(undone: Undone, again: boolean): Promise<void> {
    await this.change((stored) => ({
      ...stored,
      written: stored.written.filter((item) => item.id !== undone.item.id),
      ops: again ? [...stored.ops, redo(undone)] : stored.ops,
    }));
    // Without the entry its photo need not wait any longer.
    if (again || this.snapshot.stored.photos?.length) void this.sync();
  }

  async acceptReplacedSave(): Promise<void> {
    await this.change((stored) => ({ ...stored, replacedSave: false }));
  }

  /** The file as it is with all entries, for the share sheet or a download. */
  exportText(): string {
    return this.replay(this.snapshot.stored).text;
  }

  async markExported(): Promise<void> {
    await this.change((stored) => ({ ...stored, unsaved: false }));
  }

  /** One run at a time; a request during a run leads to one more run after it. */
  sync(): Promise<void> {
    if (this.snapshot.stored.source === 'local') return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop();
    return this.running;
  }

  private async loop(): Promise<void> {
    try {
      do {
        this.again = false;
        await this.syncOnce();
      } while (this.again);
    } finally {
      // Here and not in a `finally()` outside: a request in between would be forgotten.
      this.running = null;
    }
  }

  private async syncOnce(): Promise<void> {
    if (navigator.onLine === false) {
      this.show(this.snapshot.stored, 'offline');
      return;
    }
    if (!(this.deps.hasToken ?? (() => currentToken() !== null))()) {
      this.show(this.snapshot.stored, 'auth');
      return;
    }
    this.show(this.snapshot.stored, 'syncing');
    const { db, drive } = this.deps;
    const { key } = this.snapshot.stored;
    try {
      await exclusively(key, async () => {
        const sent = await db.get(key);
        if (!sent) return;
        const outcome = await syncPlan({
          drive,
          stored: sent,
          now: () => this.now,
          saveUpload: (upload) =>
            db.update(key, (plan) => ({ ...plan, uploads: [...plan.uploads, upload] })),
        });
        const stored = await db.update(key, (current) => afterSync(current, outcome, this.now));
        // Also in the run that gives up on an old upload.
        const isOpen = outcome.unchecked.length > 0 || stored.uploads.length > 0;
        const status = outcome.status === 'ok' && isOpen ? 'unverified' : outcome.status;
        const by = outcome.head?.file.lastModifiedBy ?? this.snapshot.changedBy;
        if (outcome.status !== 'ok' || !stored.photos?.length) return this.show(stored, status, by);
        this.show(stored, 'syncing', by);
        const problem = await this.sendPhotos(stored);
        this.show((await db.get(key)) ?? stored, problem ?? status, by);
      });
    } catch (error) {
      console.error('sync failed', error);
      const isFull = error instanceof StoreError && error.kind === 'full';
      this.show(this.snapshot.stored, isFull ? 'device-full' : 'failed');
    }
  }

  /** The entries are in the plan by now. Returns what has kept photos from following. */
  private async sendPhotos(stored: StoredPlan): Promise<SyncStatus | null> {
    const { db, drive } = this.deps;
    const { key } = stored;
    const { plan } = this.derive(stored, 'syncing', null);
    const photoOf = (entry: Entry) => ('photo' in entry && entry.photo ? [entry.photo] : []);
    const inPlan = new Set([...allEntries(plan).values()].flatMap(photoOf));
    // An entry in conflict is not in the plan yet, one that the desktop has overwritten not any more.
    const entered = [
      ...stored.ops.map((op) => (op.type === 'delete' ? null : op.entry)),
      ...stored.written.map((item) => item.entry),
    ];
    const isNamed = new Set([...inPlan, ...entered.flatMap((entry) => (entry ? photoOf(entry) : []))]);
    const forget = (path: string) =>
      db.update(key, (now) => ({ ...now, photos: now.photos?.filter((other) => other !== path) }));
    const waiting: string[] = [];
    for (const path of stored.photos ?? []) {
      if (isNamed.has(path)) waiting.push(path);
      else {
        // Taken off its entry again before it was sent.
        await forget(path);
        await db.dropPhoto(key, path);
      }
    }
    try {
      this.wanted = await sendPhotos({
        drive,
        waiting,
        inPlan,
        parents: stored.base?.parents ?? [],
        folders: stored.folders ?? {},
        load: (path) => db.photo(key, path),
        saveFolders: (folders) => db.update(key, (now) => ({ ...now, folders })),
        done: async (path) => {
          await forget(path);
          const bytes = await db.photo(key, path);
          if (bytes) await db.cachePhoto(key, { path, bytes }, this.now);
        },
      });
      return null;
    } catch (error) {
      const status = error instanceof DriveError && statusOf(error);
      if (!status) throw error;
      return status;
    }
  }
}
