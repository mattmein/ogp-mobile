/** The plans on this device (IndexedDB). */
import type { DriveFile } from '../cloud/drive';
import type { HarvestOp } from '../core/types';
import type { LedgerItem } from './ledger';

/** An upload; until the revision list was checked, it may have replaced somebody's save. */
export interface Upload {
  id: string;
  /** The version it was made from. */
  base: DriveFile;
  /** The desktop save its text goes back to (`desktopSave`). */
  save: string | null;
  /** Null until Google has answered: maybe it never arrived. */
  revisionId: string | null;
  /** To find it without an answer; null once Google has answered. */
  text: string | null;
  /** ISO time. */
  at: string;
}

export interface StoredPlan {
  /** `drive:<fileId>` or `local:<uuid>` */
  key: string;
  /** File name with `.ogp`. */
  name: string;
  source: 'drive' | 'local';
  /** Last content known from the cloud, or of the opened file. */
  baseText: string;
  base: DriveFile | null;
  /** Not yet in the cloud. */
  ops: HarvestOp[];
  /** Written down before each upload, and taken out once it is checked. */
  uploads: Upload[];
  /** An upload has replaced a desktop save for good, and the user has not been told. */
  replacedSave: boolean;
  /** What this device has put into the file. */
  written: LedgerItem[];
  openedAt: string;
  /** Local plans: changed since the last export. */
  unsaved: boolean;
}

export type StoreErrorKind =
  /** The browser gives no storage: private mode, blocked, or its database is broken. */
  | 'unavailable'
  /** Another tab holds an older version of the database open. */
  | 'blocked'
  | 'full'
  | 'missing';

export class StoreError extends Error {
  constructor(
    readonly kind: StoreErrorKind,
    options?: ErrorOptions,
  ) {
    super(kind, options);
    this.name = 'StoreError';
  }
}

const NAME = 'ogp-mobile';
const STORE = 'plans';

const storeError = (cause: unknown): StoreError => {
  if (cause instanceof StoreError) return cause;
  const full = cause instanceof DOMException && cause.name === 'QuotaExceededError';
  return new StoreError(full ? 'full' : 'unavailable', { cause });
};

export class PlanDb {
  private connection: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: () => IDBFactory = () => indexedDB) {}

  /** Latest opened first. */
  async list(): Promise<StoredPlan[]> {
    const plans = await this.run<StoredPlan[]>('readonly', (store, done) => {
      store.getAll().onsuccess = ({ target }) => done(resultOf(target));
    });
    return plans.sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1));
  }

  get(key: string): Promise<StoredPlan | undefined> {
    return this.run('readonly', (store, done) => {
      store.get(key).onsuccess = ({ target }) => done(resultOf(target));
    });
  }

  put(plan: StoredPlan): Promise<void> {
    return this.run('readwrite', (store, done) => {
      store.put(plan);
      done();
    });
  }

  delete(key: string): Promise<void> {
    return this.run('readwrite', (store, done) => {
      store.delete(key);
      done();
    });
  }

  /**
   * Reads, changes and writes in one transaction, so a second tab cannot lose an entry.
   * `change` must not wait for anything: IndexedDB would close the transaction.
   */
  update(key: string, change: (plan: StoredPlan) => StoredPlan): Promise<StoredPlan> {
    return this.run('readwrite', (store, done, fail) => {
      store.get(key).onsuccess = ({ target }) => {
        const plan = resultOf<StoredPlan | undefined>(target);
        if (!plan) return fail(new StoreError('missing'));
        try {
          const changed = change(plan);
          store.put(changed);
          done(changed);
        } catch (error) {
          fail(error instanceof DOMException ? storeError(error) : error);
        }
      };
    });
  }

  /** Resolves when the transaction is complete, not when the request is. */
  private async run<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore, done: (value: T) => void, fail: (error: unknown) => void) => void,
  ): Promise<T> {
    const transaction = await this.begin(mode);
    return new Promise<T>((resolve, reject) => {
      let result: T;
      let failure: { error: unknown } | null = null;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () =>
        reject(failure ? failure.error : storeError(transaction.error));
      const fail = (error: unknown) => {
        failure = { error };
        transaction.abort();
      };
      try {
        work(transaction.objectStore(STORE), (value) => (result = value), fail);
      } catch (error) {
        fail(storeError(error));
      }
    });
  }

  private async begin(mode: IDBTransactionMode): Promise<IDBTransaction> {
    const known = this.connection !== null;
    const db = await this.open();
    try {
      return db.transaction(STORE, mode);
    } catch (error) {
      // iOS drops the connection of an app that was in the background: open it anew once.
      this.connection = null;
      if (known) return this.begin(mode);
      throw storeError(error);
    }
  }

  private open(): Promise<IDBDatabase> {
    this.connection ??= this.connect().catch((error: unknown) => {
      this.connection = null;
      throw storeError(error);
    });
    return this.connection;
  }

  private connect(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory().open(NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new StoreError('blocked'));
      request.onsuccess = () => {
        const db = request.result;
        const forget = () => (this.connection = null);
        db.onclose = forget;
        db.onversionchange = () => {
          db.close(); // a newer version of the app waits in another tab
          forget();
        };
        resolve(db);
      };
    });
  }
}

const resultOf = <T>(target: EventTarget | null): T => (target as IDBRequest<T>).result;
