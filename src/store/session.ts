/** One open plan: what the screen shows, what waits for the cloud, and when to talk to it. */
import { currentToken } from '../cloud/auth';
import type { DriveClient } from '../cloud/drive';
import { findMissing, syncPlan } from '../cloud/sync';
import { applyOps, PlanWriteError } from '../core/harvest';
import { isDict, parsePlan } from '../core/plan';
import type { HarvestEntry, HarvestOp, PlanModel } from '../core/types';
import type { PlanDb, StoredPlan } from './db';

export type AddOp = Extract<HarvestOp, { type: 'add' }>;

export interface Conflict {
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
  | 'gone'
  | 'busy'
  | 'failed';

export interface Snapshot {
  stored: StoredPlan;
  plan: PlanModel;
  status: SyncStatus;
  conflicts: Conflict[];
  /** Own entries that were in the file once and are not any more. */
  missing: AddOp[];
  changedBy: string | null;
}

export interface SessionDeps {
  db: PlanDb;
  drive: DriveClient;
  hasToken?: () => boolean;
  now?: () => Date;
}

function harvestIds(plan: PlanModel): Set<string> {
  const ids = new Set<string>();
  for (const history of Object.values(plan.harvestLogs)) {
    if (!isDict(history) || !Array.isArray(history.records)) continue;
    for (const record of history.records) {
      if (isDict(record) && typeof record.id === 'string') ids.add(record.id);
    }
  }
  return ids;
}

export class PlanSession {
  private snapshot: Snapshot;
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private force = new Set<string>();

  private constructor(
    private readonly deps: SessionDeps,
    stored: StoredPlan,
  ) {
    this.snapshot = this.derive(stored, 'idle', null);
  }

  /** Throws `PlanFormatError` when the stored text is no plan. */
  static async open(key: string, deps: SessionDeps): Promise<PlanSession | null> {
    const stored = await deps.db.get(key);
    return stored ? new PlanSession(deps, stored) : null;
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
      return applyOps(stored.baseText, stored.ops, this.now);
    } catch (error) {
      // Somebody saved the plan with a newer desktop: show it, and let the entries wait.
      if (error instanceof PlanWriteError) return { text: stored.baseText, results: [] };
      throw error;
    }
  }

  private derive(stored: StoredPlan, status: SyncStatus, changedBy: string | null): Snapshot {
    const { text, results } = this.replay(stored);
    const plan = parsePlan(text);
    const conflicts = results.flatMap((result) => {
      const op = stored.ops.find((o) => o.opId === result.opId);
      return op && result.outcome === 'conflict' ? [{ op, current: result.current ?? null }] : [];
    });
    return {
      stored,
      plan,
      status,
      conflicts,
      missing: findMissing(stored.written, harvestIds(plan)),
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
        ? { ...stored, baseText: applyOps(stored.baseText, [op], this.now).text, unsaved: true }
        : { ...stored, ops: [...stored.ops, op] },
    );
    void this.sync();
  }

  /** The user decided a conflict: repeat the own change, or drop it. */
  async resolve(op: HarvestOp, choice: 'mine' | 'theirs'): Promise<void> {
    if (choice === 'mine') this.force.add(op.opId);
    else await this.dropOp(op.opId);
    void this.sync();
  }

  private dropOp(opId: string): Promise<void> {
    return this.change((stored) => ({
      ...stored,
      ops: stored.ops.filter((o) => o.opId !== opId),
    }));
  }

  /** An entry the desktop has overwritten: enter it again, or accept that it is gone. */
  async settleMissing(entryId: string, restore: boolean): Promise<void> {
    const op = this.snapshot.missing.find((o) => o.entry.id === entryId);
    if (!op) return;
    await this.change((stored) => ({
      ...stored,
      written: stored.written.filter((w) => w.op.entry.id !== entryId),
      ops: restore ? [...stored.ops, op] : stored.ops,
    }));
    if (restore) void this.sync();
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
    const force = new Set(this.force);
    try {
      const sent = await this.deps.db.get(this.snapshot.stored.key);
      if (!sent) return;
      const outcome = await syncPlan({
        drive: this.deps.drive,
        stored: sent,
        applyOps,
        now: () => this.now,
        force,
      });
      const sentIds = new Set(sent.ops.map((op) => op.opId));
      const stored = await this.deps.db.update(sent.key, (current) => ({
        ...current,
        name: outcome.base?.name ?? current.name,
        baseText: outcome.text,
        base: outcome.base,
        // Entries made while the upload ran are not part of the outcome yet.
        ops: [...outcome.ops, ...current.ops.filter((op) => !sentIds.has(op.opId))],
        written: outcome.written,
      }));
      for (const opId of force) this.force.delete(opId);
      const status =
        outcome.status === 'ok' ? (outcome.verified ? 'ok' : 'unverified') : outcome.status;
      this.show(stored, status, outcome.lastChangedBy);
    } catch (error) {
      console.error('sync failed', error);
      this.show(this.snapshot.stored, 'failed');
    }
  }
}
