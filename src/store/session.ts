/** One open plan: what the screen shows, what waits for the cloud, and when to talk to it. */
import { currentToken } from '../cloud/auth';
import type { DriveClient } from '../cloud/drive';
import { syncPlan, type SyncOutcome } from '../cloud/sync';
import { applyOps, entriesOf, PlanWriteError, recordId, storedSpecies } from '../core/harvest';
import { parsePlan } from '../core/plan';
import type { HarvestEntry, HarvestOp, PlanModel } from '../core/types';
import { StoreError, type PlanDb, type StoredPlan, type Upload } from './db';
import { findUndone, redo, remember, type Undone } from './ledger';

/** Somebody else changed the entry that a waiting change was made for. */
export interface Conflict {
  /** The last of the waiting changes to this entry. */
  op: HarvestOp;
  current: HarvestEntry | null;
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
  const known = {
    ...withUploads(current, unchecked, now),
    replacedSave: current.replacedSave || hasReplaced,
  };
  known.uploads = known.uploads.filter(({ id }) => !checked.includes(id));
  if (!head) return known;
  const seen = { ...known, name: head.file.name, baseText: head.text, base: head.file };
  if (status !== 'ok') return seen;
  const done = new Set(confirmed.map((op) => op.opId));
  return {
    ...seen,
    ops: current.ops.filter((op) => !done.has(op.opId)),
    written: remember(current.written, confirmed, head.text, now),
  };
}

/** After that, Google's list will not tell any more. */
const CHECK_FOR_MS = 7 * 86_400_000;

export function withUploads(current: StoredPlan, uploads: Upload[], now: Date): StoredPlan {
  const byId = new Map([...current.uploads, ...uploads].map((upload) => [upload.id, upload]));
  const isRecent = ({ at }: Upload) => now.getTime() - Date.parse(at) < CHECK_FOR_MS;
  return { ...current, uploads: [...byId.values()].filter(isRecent) };
}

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
    const entries = entriesOf(plan.harvestLogs, Object.keys(plan.harvestLogs));
    return {
      stored,
      plan,
      status,
      conflicts: [...conflicts.values()],
      undone: findUndone(
        stored.written,
        new Map(entries.map(({ entry }) => [entry.id, entry])),
        new Set(stored.ops.map(recordId)),
      ),
      changedBy,
    };
  }

  private show(stored: StoredPlan, status = this.snapshot.status, by = this.snapshot.changedBy) {
    this.snapshot = this.derive(stored, status, by);
    for (const listener of this.listeners) listener();
  }

  private async change(fn: (stored: StoredPlan) => StoredPlan): Promise<void> {
    this.show(await this.deps.db.update(this.snapshot.stored.key, fn));
  }

  /** Safe on this device when it resolves; the cloud follows on its own. */
  async record(op: HarvestOp): Promise<void> {
    await this.change((stored) =>
      stored.source === 'local'
        ? { ...stored, baseText: applyOps(stored.baseText, [op]).text, unsaved: true }
        : { ...stored, ops: [...stored.ops, op] },
    );
    void this.sync();
  }

  /** The user decided a conflict: put the own change on top of the other, or drop it. */
  async resolve({ op, current }: Conflict, choice: 'mine' | 'theirs'): Promise<void> {
    const mine: HarvestOp[] = [];
    if (choice === 'mine') {
      if (current) mine.push({ ...op, base: current } as HarvestOp);
      else if (op.type !== 'delete') {
        mine.push({ ...op, ...storedSpecies(this.snapshot.plan, op.targetId), type: 'add' });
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
    if (again) void this.sync();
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
          saveUpload: (upload) => db.update(key, (plan) => withUploads(plan, [upload], this.now)),
        });
        const stored = await db.update(key, (current) => afterSync(current, outcome, this.now));
        // Also in the run that gives up on an old upload.
        const isOpen = outcome.unchecked.length > 0 || stored.uploads.length > 0;
        const status = outcome.status === 'ok' && isOpen ? 'unverified' : outcome.status;
        this.show(stored, status, outcome.head?.file.lastModifiedBy ?? this.snapshot.changedBy);
      });
    } catch (error) {
      console.error('sync failed', error);
      const isFull = error instanceof StoreError && error.kind === 'full';
      this.show(this.snapshot.stored, isFull ? 'device-full' : 'failed');
    }
  }
}
