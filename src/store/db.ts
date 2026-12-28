/** The plans on this device (IndexedDB). */
import type { DriveFile } from '../cloud/drive';
import type { Folders } from '../cloud/photos';
import type { Op } from '../core/types';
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
  ops: Op[];
  /** Written down before each upload, and taken out once it is checked. */
  uploads: Upload[];
  /** An upload has replaced a desktop save for good, and the user has not been told. */
  replacedSave: boolean;
  /** What this device has put into the file. */
  written: LedgerItem[];
  openedAt: string;
  /** Local plans: changed since the last export. */
  unsaved: boolean;
  /** Paths of the photos that are not yet in the cloud. Plans of an older app have none. */
  photos?: string[];
  /** Where in Drive photos go. */
  folders?: Folders;
}

/** A picture on this device. Its bytes, because Safari has lost blobs in its database. */
export interface StoredPhoto {
  /** Path in the plan, for example `pest_photos/….jpg`. */
  path: string;
  bytes: ArrayBuffer;
}
/** `idleSince` only where Drive has the picture, too: those may go when there are too many. */
type PhotoRecord = StoredPhoto & { planKey: string; idleSince?: string };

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
const PLANS = 'plans';
const PHOTOS = 'photos';
const IDLE = 'idleSince';
/** Pictures kept although Drive has them. */
const IDLE_LIMIT = 40;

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
    const plans = await this.run<StoredPlan[]>('readonly', ({ plans: store }, done) => {
      store.getAll().onsuccess = ({ target }) => done(resultOf(target));
    });
    return plans.sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1));
  }

  get(key: string): Promise<StoredPlan | undefined> {
    return this.run('readonly', ({ plans }, done) => {
      plans.get(key).onsuccess = ({ target }) => done(resultOf(target));
    });
  }

  put(plan: StoredPlan): Promise<void> {
    return this.run('readwrite', ({ plans }, done) => {
      plans.put(plan);
      done();
    });
  }

  delete(key: string): Promise<void> {
    return this.run('readwrite', ({ plans, photos }, done) => {
      plans.delete(key);
      photos.delete(IDBKeyRange.bound([key], [key, []]));
      done();
    });
  }

  /**
   * Reads, changes and writes in one transaction, so a second tab cannot lose an entry.
   * `change` must not wait for anything: IndexedDB would close the transaction. A photo is
   * stored together with the entry it belongs to, or not at all.
   */
  update(
    key: string,
    change: (plan: StoredPlan) => StoredPlan,
    photo?: StoredPhoto,
  ): Promise<StoredPlan> {
    return this.run('readwrite', ({ plans: store, photos }, done, fail) => {
      store.get(key).onsuccess = ({ target }) => {
        const plan = resultOf<StoredPlan | undefined>(target);
        if (!plan) return fail(new StoreError('missing'));
        try {
          const changed = change(plan);
          store.put(changed);
          if (photo) photos.put({ ...photo, planKey: key } satisfies PhotoRecord);
          done(changed);
        } catch (error) {
          fail(error instanceof DOMException ? storeError(error) : error);
        }
      };
    });
  }

  // -- photos

  photo(planKey: string, path: string): Promise<ArrayBuffer | null> {
    return this.run('readonly', ({ photos }, done) => {
      photos.get([planKey, path]).onsuccess = ({ target }) =>
        done(resultOf<PhotoRecord | undefined>(target)?.bytes ?? null);
    });
  }

  /** A picture that Drive has: kept for the next look at it, and gone when it gets crowded. */
  cachePhoto(planKey: string, photo: StoredPhoto, now: Date): Promise<void> {
    return this.run('readwrite', ({ photos }, done) => {
      photos.put({ ...photo, planKey, idleSince: now.toISOString() } satisfies PhotoRecord);
      photos.index(IDLE).getAllKeys().onsuccess = ({ target }) => {
        // Oldest first. What still waits for Drive has no date and is not in this index.
        for (const key of resultOf<IDBValidKey[]>(target).slice(0, -IDLE_LIMIT)) photos.delete(key);
      };
      done();
    });
  }

  dropPhoto(planKey: string, path: string): Promise<void> {
    return this.run('readwrite', ({ photos }, done) => {
      photos.delete([planKey, path]);
      done();
    });
  }

  /** Resolves when the transaction is complete, not when the request is. */
  private async run<T>(
    mode: IDBTransactionMode,
    work: (
      stores: { plans: IDBObjectStore; photos: IDBObjectStore },
      done: (value: T) => void,
      fail: (error: unknown) => void,
    ) => void,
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
        const stores = { plans: transaction.objectStore(PLANS), photos: transaction.objectStore(PHOTOS) };
        work(stores, (value) => (result = value), fail);
      } catch (error) {
        fail(storeError(error));
      }
    });
  }

  private async begin(mode: IDBTransactionMode): Promise<IDBTransaction> {
    const known = this.connection !== null;
    const db = await this.open();
    try {
      return db.transaction([PLANS, PHOTOS], mode);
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
      const request = this.factory().open(NAME, 2);
      request.onupgradeneeded = ({ oldVersion }) => {
        const db = request.result;
        if (oldVersion < 1) db.createObjectStore(PLANS, { keyPath: 'key' });
        db.createObjectStore(PHOTOS, { keyPath: ['planKey', 'path'] }).createIndex(IDLE, IDLE);
      };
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
