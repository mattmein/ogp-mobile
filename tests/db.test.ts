import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HarvestOp } from '../src/core/types';
import { PlanDb, type StoredPlan } from '../src/store/db';

let factory: IDBFactory;
let db: PlanDb;
beforeEach(() => {
  factory = new IDBFactory();
  db = new PlanDb(() => factory);
});

const plan = (key: string, openedAt = '2027-01-01'): StoredPlan => ({
  key,
  name: `${key}.ogp`,
  source: 'local',
  baseText: '{"ä": 1.0}',
  base: null,
  ops: [],
  uploads: [],
  replacedSave: false,
  written: [],
  openedAt,
  unsaved: false,
});
const photo = (name: string) => ({ path: `p/${name}`, bytes: new Uint8Array([1, 2, 3]).buffer });
const op = (opId: string) => ({ type: 'delete', opId }) as HarvestOp;

describe('PlanDb', () => {
  it('stores, lists the latest first, and deletes', async () => {
    await db.put(plan('a', '2027-01-01'));
    await db.put(plan('b', '2027-02-01'));
    expect((await db.list()).map((p) => p.key)).toEqual(['b', 'a']);
    expect(await db.get('a')).toEqual(plan('a'));
    await db.delete('a');
    expect(await db.get('a')).toBeUndefined();
  });

  it('survives a restart of the app', async () => {
    await db.put(plan('a'));
    expect(await new PlanDb(() => factory).get('a')).toEqual(plan('a'));
  });

  it('loses no entry when two tabs write at once', async () => {
    await db.put(plan('a'));
    const other = new PlanDb(() => factory);
    const ids = Array.from({ length: 20 }, (_, i) => `op-${i}`);
    await Promise.all(
      ids.map((id, i) =>
        (i % 2 ? db : other).update('a', (p) => ({ ...p, ops: [...p.ops, op(id)] })),
      ),
    );
    expect((await db.get('a'))?.ops.map((o) => o.opId).sort()).toEqual([...ids].sort());
  });

  it('changes nothing when the change fails', async () => {
    await db.put(plan('a'));
    const broken = db.update('a', () => {
      throw new Error('broken');
    });
    await expect(broken).rejects.toThrow('broken');
    expect(await db.get('a')).toEqual(plan('a'));
  });

  it('opens the plans of the app before photos', async () => {
    await new Promise<void>((resolve, reject) => {
      const old = factory.open('ogp-mobile', 1);
      old.onupgradeneeded = () => old.result.createObjectStore('plans', { keyPath: 'key' }).put(plan('a'));
      old.onsuccess = () => {
        old.result.close();
        resolve();
      };
      old.onerror = () => reject(old.error);
    });
    expect(await db.get('a')).toEqual(plan('a'));
    await db.update('a', (p) => p, photo('1'));
    expect(await db.photo('a', 'p/1')).toEqual(photo('1').bytes);
  });

  it('stores a photo with its entry or not at all, and deletes it with its plan', async () => {
    await db.put(plan('a'));
    await db.put(plan('b'));
    const broken = db.update('a', () => {
      throw new Error('broken');
    }, photo('1'));
    await expect(broken).rejects.toThrow('broken');
    expect(await db.photo('a', 'p/1')).toBeNull();
    await db.update('a', (p) => p, photo('1'));
    await db.update('b', (p) => p, photo('1'));
    await db.delete('a');
    expect(await db.photo('a', 'p/1')).toBeNull();
    expect(await db.photo('b', 'p/1')).not.toBeNull();
  });

  it('throws away the oldest photos that Drive has, never one that waits', async () => {
    await db.put(plan('a'));
    await db.update('a', (p) => p, photo('waiting'));
    for (let i = 0; i < 45; i++) await db.cachePhoto('a', photo(String(i)), new Date(Date.UTC(2027, 0, 1, 0, i)));
    const kept = await Promise.all(Array.from({ length: 45 }, (_, i) => db.photo('a', `p/${i}`)));
    expect(kept.findIndex(Boolean)).toBe(5);
    expect(await db.photo('a', 'p/waiting')).not.toBeNull();
  });

  it('says what is wrong', async () => {
    await expect(db.update('x', (p) => p)).rejects.toMatchObject({ kind: 'missing' });
    const blocked = new PlanDb(() => {
      throw new DOMException('no', 'SecurityError');
    });
    await expect(blocked.list()).rejects.toMatchObject({ name: 'StoreError', kind: 'unavailable' });
  });
});
