import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { syncPlan, type SyncDrive } from '../src/cloud/sync';
import { allEntries, applyOps, desktopSave, recordId, sameEntry } from '../src/core/changes';
import { parsePlan } from '../src/core/plan';
import type { HarvestEntry, HarvestOp, Op } from '../src/core/types';
import type { StoredPlan } from '../src/store/db';
import { findUndone, redo } from '../src/store/ledger';
import { afterSync } from '../src/store/session';
import { FakeDrive, type FakeRequest } from './support/fakeDrive';

// -- a small plan, and what a gardener does at the desktop -------------------------------

interface Item {
  item_id: string;
  x?: number;
  children?: Item[];
}
interface Doc {
  metadata: { modified: string };
  objects: Item[];
  harvest_logs?: Record<string, { records: HarvestEntry[] }>;
}
const read = (text: string) => JSON.parse(text) as Doc;
let saves = 0;
/** The desktop writes everything it has open, with a new time. */
const save = (opened: string, change: (doc: Doc) => unknown = () => {}): string => {
  const doc = read(opened);
  change(doc);
  doc.metadata.modified = `2027-07-01T09:00:00.${String(++saves).padStart(6, '0')}+00:00`;
  return JSON.stringify(doc, null, 2);
};
const plant = (item_id: string) => (doc: Doc) => doc.objects.push({ item_id });
const dig = (item_id: string) => (doc: Doc) =>
  (doc.objects = doc.objects.filter((object) => object.item_id !== item_id));
const EMPTY = save('{"version":"1.5","metadata":{},"objects":[{"item_id":"bed","x":1}]}');
const NOW = new Date('2027-07-01T10:00:00Z');

const entry = (id: string, quantity = 1): HarvestEntry => ({
  id,
  date: '2027-07-01',
  quantity,
  unit: 'kg',
  quality: '',
  notes: '',
  journalNoteId: null,
});
const add = (id: string, quantity = 1, targetId = 'bed'): HarvestOp => ({
  type: 'add',
  opId: `add-${id}`,
  targetId,
  speciesKey: 'daucus carota',
  speciesName: 'Karotte',
  entry: entry(id, quantity),
  noteText: '',
});
const edit = (id: string, from: number, to: number): HarvestOp => ({
  type: 'edit',
  opId: `edit-${id}-${to}`,
  targetId: 'bed',
  entry: entry(id, to),
  noteText: '',
  base: entry(id, from),
});
const remove = (id: string, quantity = 1): HarvestOp => ({
  type: 'delete',
  opId: `delete-${id}`,
  targetId: 'bed',
  base: entry(id, quantity),
});

const entriesIn = (text: string): HarvestEntry[] =>
  Object.values(read(text).harvest_logs ?? {}).flatMap((log) => log.records);
const idsIn = (text: string) => entriesIn(text).map((record) => record.id);
const quantityIn = (text: string, id: string) =>
  entriesIn(text).find((record) => record.id === id)?.quantity;
const itemsIn = (text: string) => read(text).objects.map((object) => object.item_id);

/** One device: keeps what it is told to keep, as store/session does. */
class Phone {
  stored: StoredPlan;
  constructor(
    readonly drive: FakeDrive,
    readonly user: string,
    readonly fileId: string,
  ) {
    this.stored = {
      key: `drive:${fileId}`,
      name: 'Garten.ogp',
      source: 'drive',
      baseText: '',
      base: null,
      ops: [],
      uploads: [],
      replacedSave: false,
      written: [],
      openedAt: NOW.toISOString(),
      unsaved: false,
    };
  }

  enter(...ops: Op[]): this {
    this.stored = { ...this.stored, ops: [...this.stored.ops, ...ops] };
    return this;
  }

  get undone() {
    const { written, baseText, ops } = this.stored;
    return findUndone(written, allEntries(parsePlan(baseText)), new Set(ops.map(recordId)));
  }

  /** `diesAfter`: the app is closed after so many answers; only what is stored is kept. */
  async sync(options: { now?: Date; diesAfter?: number } = {}) {
    const client = this.drive.client(this.user);
    let left = options.diesAfter ?? Infinity;
    let isDead = false;
    let die: (error: Error) => void = () => {};
    const death = new Promise<never>((_, reject) => (die = reject));
    const alive = <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        if (left-- > 0) return call(...args);
        isDead = true;
        die(new Error('closed'));
        return death;
      };
    const drive: SyncDrive = {
      getMeta: alive((id) => client.getMeta(id)),
      download: alive((id) => client.download(id)),
      listRevisions: alive((id) => client.listRevisions(id)),
      downloadRevision: alive((id, revision) => client.downloadRevision(id, revision)),
      update: alive((id, text) => client.update(id, text)),
    };
    const outcome = await Promise.race([
      death,
      syncPlan({
        drive,
        stored: this.stored,
        now: () => options.now ?? NOW,
        saveUpload: async (upload) => {
          if (isDead) return;
          const uploads = [...this.stored.uploads, { ...upload }];
          this.stored = { ...this.stored, uploads };
        },
        sleep: async (ms) => void this.drive.sleeps.push(ms),
      }),
    ]);
    this.stored = afterSync(this.stored, outcome, options.now ?? NOW);
    const { baseText: text, base, ops, written } = this.stored;
    const { unchecked, hasReplaced } = outcome;
    const check = hasReplaced ? 'replaced' : unchecked.length ? 'unknown' : 'ok';
    return { status: outcome.status, check, text, base, ops, written };
  }
}

/** A shared file, opened on Anna's and Ben's phones. */
async function garden(text = EMPTY, rights: Record<string, 'reader' | 'writer'> = {}) {
  const drive = new FakeDrive();
  const file = drive.addFile('Garten.ogp', text, { anna: 'writer', ben: 'writer', ...rights });
  const phones = [new Phone(drive, 'anna', file.id), new Phone(drive, 'ben', file.id)] as const;
  for (const phone of phones) await phone.sync();
  drive.log.length = 0;
  return { drive, file, anna: phones[0], ben: phones[1], cloud: () => drive.text(file.id) };
}
/** Runs `action` once, when the first request of this kind arrives. */
const once = (kind: FakeRequest['kind'], action: () => unknown) => {
  let done = false;
  return async (request: FakeRequest) => {
    if (done || request.kind !== kind) return;
    done = true;
    await action();
  };
};

// -- one after the other -------------------------------------------------------------

describe('syncPlan', () => {
  it('brings an entry into the file and checks the result', async () => {
    const { drive, anna, cloud } = await garden();
    const outcome = await anna.enter(add('a')).sync();
    expect(outcome).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(outcome.base?.lastModifiedBy).toBe('anna');
    expect(outcome.text).toBe(cloud());
    expect(idsIn(cloud())).toEqual(['a']);
    expect(drive.kinds()).toEqual(['meta', 'update', 'revisions', 'meta']);
  });

  it('only looks when there is nothing to do', async () => {
    const { drive, anna } = await garden();
    expect((await anna.sync()).status).toBe('ok');
    expect(drive.kinds()).toEqual(['meta']);
    expect(drive.log.map((r) => r.method)).toEqual(['GET']);
  });

  it('fetches what others have changed', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.write(file.id, save(cloud(), plant('apple')), 'desktop');
    const outcome = await anna.sync();
    expect(itemsIn(outcome.text)).toEqual(['bed', 'apple']);
    expect(outcome.base).toMatchObject({ id: file.id, lastModifiedBy: 'desktop' });
  });

  it('keeps a layout change made since the plan was opened', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.write(file.id, save(cloud(), plant('apple')), 'desktop');
    await anna.enter(add('a')).sync();
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it('downloads again when the file changes during the download', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.write(file.id, save(cloud(), plant('apple')), 'desktop');
    drive.onAnswer = once('download', () => drive.write(file.id, save(cloud(), plant('pear')), 'desktop'));
    const outcome = await anna.sync();
    expect(itemsIn(outcome.text)).toEqual(['bed', 'apple', 'pear']);
    expect(outcome.base?.headRevisionId).toBe(file.revisions.at(-1)?.id);
  });

  it('writes the end of a chain of changes to one entry', async () => {
    const { anna, cloud } = await garden();
    await anna.enter(add('a'), edit('a', 1, 2), add('b'), remove('b')).sync();
    expect(idsIn(cloud())).toEqual(['a']);
    expect(quantityIn(cloud(), 'a')).toBe(2);
    expect(anna.stored.ops).toEqual([]);
  });
});

// -- at the same time ------------------------------------------------------------------

describe('a write between the last look and the upload', () => {
  it('is found in the revision list and brought back', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.onRequest = once('update', () =>
      drive.write(file.id, save(cloud(), plant('apple')), 'desktop'),
    );
    const outcome = await anna.enter(add('a')).sync();
    expect(outcome).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it('is brought back even if a third device has gone on from our upload', async () => {
    const { drive, file, anna, ben, cloud } = await garden();
    drive.onRequest = once('update', () =>
      drive.write(file.id, save(cloud(), plant('apple')), 'desktop'),
    );
    drive.onAnswer = once('update', async () => {
      drive.onRequest = () => {};
      await ben.enter(add('b')).sync();
    });
    await anna.enter(add('a')).sync();
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud()).sort()).toEqual(['a', 'b']);
  });

  /**
   * Ben's upload was made from the version before Anna's first entry, so his text lacks
   * it. Repeating Anna's second entry on his text alone would lose the first one.
   */
  it('does not take the gaps of a stale version for deletions', async () => {
    const { drive, file, anna, cloud } = await garden();
    const stale = applyOps(cloud(), [add('b')]).text;
    await anna.enter(add('a1')).sync();
    drive.onRequest = once('update', () => drive.write(file.id, stale, 'ben'));
    await anna.enter(add('a2')).sync();
    expect(idsIn(cloud()).sort()).toEqual(['a1', 'a2', 'b']);
  });

  it('does not take back an edit that a stale version has missed', async () => {
    const { drive, file, anna, cloud } = await garden(applyOps(EMPTY, [add('x')]).text);
    const stale = applyOps(cloud(), [add('b')]).text;
    await anna.enter(edit('x', 1, 2)).sync();
    drive.onRequest = once('update', () => drive.write(file.id, stale, 'ben'));
    await anna.enter(add('a')).sync();
    expect(idsIn(cloud()).sort()).toEqual(['a', 'b', 'x']);
    expect(quantityIn(cloud(), 'x')).toBe(2);
  });

  it('is brought back by the next run when the app was closed before the check', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.onRequest = once('update', () =>
      drive.write(file.id, save(cloud(), plant('apple')), 'desktop'),
    );
    await expect(anna.enter(add('a')).sync({ diesAfter: 2 })).rejects.toThrow('closed');
    expect(itemsIn(cloud())).toEqual(['bed']);
    expect(anna.stored.ops).toHaveLength(1);
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });
});

it('enters again what somebody overwrote right after the upload', async () => {
  const { drive, file, anna, cloud } = await garden();
  const stale = save(cloud(), plant('apple'));
  drive.onAnswer = once('update', () => drive.write(file.id, stale, 'desktop'));
  const outcome = await anna.enter(add('a')).sync();
  expect(outcome).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
  expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
  expect(idsIn(cloud())).toEqual(['a']);
});

it('gives up for now when others never stop writing', async () => {
  const { drive, file, anna, cloud } = await garden();
  let n = 0;
  const base = cloud();
  drive.onAnswer = ({ kind }) => {
    if (kind === 'update') drive.write(file.id, save(base, plant(`v${n++}`)), 'desktop');
  };
  const outcome = await anna.enter(add('a')).sync();
  expect(outcome).toMatchObject({ status: 'busy', text: base });
  expect(outcome.ops).toHaveLength(1);
  expect(n).toBeLessThanOrEqual(10);
  drive.onAnswer = () => {};
  expect((await anna.sync()).status).toBe('ok');
  expect(idsIn(cloud())).toEqual(['a']);
});

// -- trouble on the way ------------------------------------------------------------------

describe('an upload without an answer', () => {
  it.each([
    ['after', 1],
    ['before', 2],
  ] as const)('lost %s it arrived: entered once', async (moment, uploads) => {
    const { drive, file, anna, cloud } = await garden();
    let first = true;
    drive.fail = ({ kind }) => {
      if (kind !== 'update' || !first) return undefined;
      first = false;
      return moment;
    };
    const outcome = await anna.enter(add('a'), add('b')).sync();
    expect(outcome).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(idsIn(cloud())).toEqual(['a', 'b']);
    expect(drive.kinds().filter((kind) => kind === 'update')).toHaveLength(uploads);
    expect(file.revisions).toHaveLength(2);
  });

  it('is still checked for what it has overwritten', async () => {
    const { drive, file, anna, cloud } = await garden();
    let first = true;
    drive.onRequest = once('update', () =>
      drive.write(file.id, save(cloud(), plant('apple')), 'desktop'),
    );
    drive.fail = ({ kind }) => {
      if (kind !== 'update' || !first) return undefined;
      first = false;
      return 'after';
    };
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'ok' });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it('keeps the entry when the network stays away, and finds it later', async () => {
    const { drive, file, anna, cloud } = await garden();
    let gone = false;
    drive.fail = ({ kind }) => {
      if (gone) return 'before';
      if (kind !== 'update') return undefined;
      gone = true;
      return 'after';
    };
    const outcome = await anna.enter(add('a')).sync();
    expect(outcome).toMatchObject({ status: 'offline', written: [] });
    expect(outcome.ops).toHaveLength(1);
    drive.fail = () => undefined;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(idsIn(cloud())).toEqual(['a']);
    expect(file.revisions).toHaveLength(2);
    expect(anna.stored.written).toHaveLength(1);
  });
});

it('waits for a revision list that trails behind', async () => {
  const { drive, anna } = await garden();
  drive.revisionLag = 1;
  expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'ok' });
  expect(drive.sleeps).toEqual([1000]);
  drive.revisionLag = 9;
  expect(await anna.enter(add('b')).sync()).toMatchObject({ status: 'ok', check: 'unknown', ops: [] });
});

describe('an upload that could not be checked yet', () => {
  /** The desktop saves in the last moment, and Google's list does not show it for a while. */
  const hidden = async (lag: number, failure?: 'after') => {
    const all = await garden();
    const saved = save(EMPTY, plant('apple'));
    all.drive.onRequest = once('update', () => {
      all.drive.write(all.file.id, saved, 'desktop');
      all.drive.revisionLag = lag;
    });
    let first = true;
    all.drive.fail = ({ kind }) => {
      if (kind !== 'update' || !first) return undefined;
      first = false;
      return failure;
    };
    return all;
  };

  it.each([
    [1, undefined],
    [1, 'after'],
    [2, 'after'],
  ] as const)('list %i requests behind, answer %s: waits for it', async (lag, failure) => {
    const { anna, cloud } = await hidden(lag, failure);
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it.each([undefined, 'after'] as const)('answer %s: stays open until the list is there', async (failure) => {
    const { drive, anna, cloud } = await hidden(99, failure);
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'unknown', ops: [] });
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'unknown' });
    expect(anna.stored.uploads).toHaveLength(1);
    drive.revisionLag = 0;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok' });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
    expect(anna.stored.uploads).toEqual([]);
  });

  it('is found again behind later uploads, also when they undo the entry', async () => {
    const { drive, anna, cloud } = await hidden(99);
    await anna.enter(add('a')).sync();
    await anna.enter(add('b')).sync();
    await anna.enter(remove('a')).sync();
    drive.revisionLag = 0;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok' });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toContain('b');
  });

  it('does not keep new entries waiting when an old version does not load', async () => {
    const { drive, anna, cloud } = await hidden(99);
    await anna.enter(add('a')).sync();
    drive.revisionLag = 0;
    drive.fail = ({ kind }) => (kind === 'revision' ? 'before' : undefined);
    expect(await anna.enter(add('b')).sync()).toMatchObject({ status: 'ok', check: 'unknown', ops: [] });
    expect(idsIn(cloud())).toEqual(['a', 'b']);
    drive.fail = () => undefined;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok' });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a', 'b']);
  });

  it('is checked much later without mistaking an old save for the newest', async () => {
    const { drive, file, anna, cloud } = await hidden(99);
    await anna.enter(add('a')).sync();
    const old = save(cloud(), plant('old'));
    drive.write(file.id, old, 'desktop');
    for (let i = 0; i < 12; i++) drive.write(file.id, save(cloud(), plant(`v${i}`)), 'desktop');
    const newest = cloud();
    // A phone that was behind brings the old one up, and puts the newest back.
    drive.write(file.id, applyOps(old, [add('b')]).text, 'ben');
    drive.write(file.id, applyOps(newest, [add('b')]).text, 'ben');
    drive.revisionLag = 0;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'replaced' });
    expect(cloud()).toBe(applyOps(newest, [add('b')]).text);
  });

  it('is not looked for forever when it never arrived', async () => {
    const { drive, file, anna, cloud } = await garden();
    let isGone = false;
    drive.fail = ({ kind }) => ((isGone ||= kind === 'update') ? 'before' : undefined);
    expect((await anna.enter(add('a')).sync()).status).toBe('offline');
    drive.fail = () => undefined;
    for (let i = 0; i < 25; i++) drive.write(file.id, save(cloud(), plant(`v${i}`)), 'desktop');
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it.each([400, 410, 403])('does not stop everything when an old version answers with %i', async (status) => {
    const { drive, anna, cloud } = await hidden(99);
    await anna.enter(add('a')).sync();
    drive.revisionLag = 0;
    drive.fail = ({ kind }) => (kind === 'revision' ? { status } : undefined);
    expect(await anna.enter(add('b')).sync()).toMatchObject({ status: 'ok', check: 'unknown', ops: [] });
    expect(idsIn(cloud())).toEqual(['a', 'b']);
  });

  it('leaves the file alone when a version that shows the order cannot be read', async () => {
    const { drive, file, anna, cloud } = await garden();
    const first = file.revisions[0]?.id;
    drive.write(file.id, save(EMPTY, plant('apple')), 'desktop');
    await anna.sync();
    const newest = cloud();
    // A phone that was behind brings the first save up again in the last moment.
    const behind = applyOps(EMPTY, [add('b')]).text;
    drive.onRequest = once('update', () => drive.write(file.id, behind, 'ben'));
    drive.fail = ({ url }) => (url.pathname.endsWith(`/revisions/${first}`) ? { status: 403 } : undefined);
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'unknown', ops: [] });
    expect(cloud()).toBe(applyOps(newest, [add('a')]).text);
    drive.fail = () => undefined;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok' });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud()).sort()).toEqual(['a', 'b']);
  });

  it('is found by its size, without downloading the others', async () => {
    const { drive, file, anna, cloud } = await garden();
    let isGone = false;
    drive.fail = ({ kind }) => {
      if (isGone) return 'before';
      isGone = kind === 'update';
      return isGone ? 'after' : undefined;
    };
    expect((await anna.enter(add('a')).sync()).status).toBe('offline');
    drive.fail = () => undefined;
    for (let i = 0; i < 9; i++) drive.write(file.id, save(cloud(), plant(`v${i}`)), 'desktop');
    drive.log.length = 0;
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(drive.kinds().filter((kind) => kind === 'revision')).toHaveLength(1);
  });

  it('is not given up in the middle of a repair', async () => {
    const now = new Date(NOW.getTime() + 8 * 86_400_000);
    for (let diesAfter = 3; diesAfter < 12; diesAfter++) {
      const { anna, cloud } = await hidden(0);
      await expect(anna.enter(add('a')).sync({ diesAfter: 2 })).rejects.toThrow('closed');
      await anna.sync({ now, diesAfter }).catch(() => {});
      expect(await anna.sync({ now })).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
      expect(itemsIn(cloud()), `closed after ${diesAfter}`).toEqual(['bed', 'apple']);
      expect(idsIn(cloud())).toEqual(['a']);
    }
  });

  it('is not noted down again by a run that ends late', async () => {
    const { anna } = await hidden(Infinity);
    await anna.enter(add('a')).sync();
    const [upload] = anna.stored.uploads;
    if (!upload) throw new Error('not stored');
    const late = { status: 'offline', head: null, confirmed: [], checked: [], hasReplaced: false } as const;
    const outcome = { ...late, confirmed: [], checked: [], unchecked: [upload] };
    expect(afterSync({ ...anna.stored, uploads: [] }, outcome, NOW).uploads).toEqual([]);
  });

  it('is given up after a week, and that run still says so', async () => {
    const { anna } = await hidden(Infinity);
    await anna.enter(add('a')).sync();
    const later = { now: new Date(NOW.getTime() + 8 * 86_400_000) };
    expect(await anna.sync(later)).toMatchObject({ check: 'unknown' });
    expect(anna.stored.uploads).toEqual([]);
    expect(await anna.sync(later)).toMatchObject({ check: 'ok' });
  });

  it('takes little room: no plan texts once Google has answered', async () => {
    const { anna } = await hidden(Infinity);
    await anna.enter(add('a')).sync();
    expect(anna.stored.uploads).toMatchObject([{ text: null, base: { name: 'Garten.ogp' } }]);
  });
});

it('tries an upload three times and does not pile up copies', async () => {
  const { drive, anna, cloud } = await garden();
  drive.fail = ({ kind }) => (kind === 'update' || kind === 'revisions' ? 'before' : undefined);
  anna.enter(add('a'));
  for (let i = 0; i < 4; i++) expect(await anna.sync()).toMatchObject({ status: 'offline' });
  expect(anna.stored.uploads).toHaveLength(1);
  drive.fail = ({ kind }) => (kind === 'update' ? 'before' : undefined);
  drive.log.length = 0;
  for (let i = 0; i < 4; i++) expect(await anna.sync()).toMatchObject({ status: 'offline' });
  expect(drive.kinds().filter((kind) => kind === 'update')).toHaveLength(12);
  expect(anna.stored.uploads).toHaveLength(1);
  drive.fail = () => undefined;
  expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
  expect(idsIn(cloud())).toEqual(['a']);
});

it('never writes into a file of a newer desktop, but shows it', async () => {
  const { drive, file, anna } = await garden();
  const newer = JSON.stringify({ ...read(EMPTY), version: '9.0' });
  drive.write(file.id, newer, 'desktop');
  expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'newer', text: newer, ops: [add('a')] });
  expect(drive.kinds()).not.toContain('update');
});

it.each(['kein JSON', '', 'null', '[]', '{"a":1}'])('leaves a file that is no plan alone: %s', async (junk) => {
  const { drive, file, anna, cloud } = await garden();
  drive.write(file.id, junk, 'desktop');
  await expect(anna.sync()).rejects.toThrow();
  await expect(anna.enter(add('a')).sync()).rejects.toThrow();
  expect(anna.stored.baseText).toBe(EMPTY);
  expect(drive.kinds()).not.toContain('update');
  drive.write(file.id, save(EMPTY, plant('apple')), 'desktop');
  expect(await anna.sync()).toMatchObject({ status: 'ok', ops: [] });
  expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
});

it('says so when Google does not show the revisions', async () => {
  const { drive, anna, cloud } = await garden();
  drive.fail = ({ kind }) =>
    kind === 'revisions' ? { status: 403, reason: 'insufficientFilePermissions' } : undefined;
  const outcome = await anna.enter(add('a')).sync();
  expect(outcome).toMatchObject({ status: 'ok', check: 'unknown', ops: [] });
  expect(idsIn(cloud())).toEqual(['a']);
});

describe('what keeps the entries on the device', () => {
  it('offline', async () => {
    const { drive, anna } = await garden();
    drive.fail = () => 'before';
    const outcome = await anna.enter(add('a')).sync();
    expect(outcome).toMatchObject({ status: 'offline', text: EMPTY });
    expect(outcome.ops).toHaveLength(1);
  });

  it('an expired token', async () => {
    const { drive, anna, cloud } = await garden();
    drive.expired.add('anna');
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'auth', ops: [add('a')] });
    drive.expired.clear();
    await anna.sync();
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it('read-only rights, and shows the newest plan all the same', async () => {
    const { drive, file, anna, cloud } = await garden();
    file.rights.anna = 'reader';
    drive.write(file.id, save(cloud(), plant('apple')), 'desktop');
    const outcome = await anna.enter(add('a')).sync();
    expect(outcome).toMatchObject({ status: 'read-only', ops: [add('a')] });
    expect(itemsIn(outcome.text)).toEqual(['bed', 'apple']);
    expect(drive.kinds()).not.toContain('update');
  });

  it('rights withdrawn at the last moment', async () => {
    const { drive, file, anna } = await garden();
    drive.onRequest = once('update', () => (file.rights.anna = 'reader'));
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'read-only', ops: [add('a')] });
  });

  it('a file in the trash or gone', async () => {
    const { drive, file, anna } = await garden();
    file.trashed = true;
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'gone', ops: [add('a')] });
    file.trashed = false;
    file.openToApp = false;
    expect(await anna.sync()).toMatchObject({ status: 'gone', text: EMPTY });
    expect(drive.kinds()).not.toContain('update');
  });

  it('a server in trouble', async () => {
    const { drive, anna } = await garden();
    drive.fail = () => ({ status: 503 });
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'busy', ops: [add('a')] });
  });
});

it('tells a full Google storage from missing rights', async () => {
  const { drive, anna } = await garden();
  drive.fail = ({ kind }) =>
    kind === 'update' ? { status: 403, reason: 'storageQuotaExceeded' } : undefined;
  expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'full', ops: [add('a')] });
});

// -- what the desktop did in between ---------------------------------------------------

describe('a desktop save that an upload has replaced', () => {
  const start = save(EMPTY, (doc) => doc.objects.push({ item_id: 'apple' }, { item_id: 'pear' }));
  /** The desktop saves between Anna's last look and her upload. */
  const race = async (change: (doc: Doc) => unknown) => {
    const all = await garden(start);
    const saved = save(start, change);
    all.drive.onRequest = once('update', () => all.drive.write(all.file.id, saved, 'desktop'));
    return { ...all, saved };
  };
  const group = (doc: Doc) => (doc.objects = [{ item_id: 'group', children: doc.objects }]);

  it.each([
    ['deletes', dig('bed')],
    ['groups', group],
    ['changes the order', (doc: Doc) => doc.objects.reverse()],
    ['moves', (doc: Doc) => (doc.objects[0] = { item_id: 'bed', x: 7 })],
  ])('%s: exactly that comes back, with the new entry', async (_, change) => {
    const { anna, cloud, saved } = await race(change);
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(cloud()).toBe(applyOps(saved, [add('a')]).text);
  });

  /** The phone went into a pocket right after the upload, the desktop went on the next day. */
  it('is not mistaken for one that the upload was made from', async () => {
    const { drive, file, anna, cloud } = await garden(start);
    const first = save(start, plant('plum'));
    drive.write(file.id, first, 'desktop');
    let gone = false;
    drive.fail = ({ kind }) => {
      if (gone) return 'before';
      gone = kind === 'update';
      return gone ? 'after' : undefined;
    };
    expect((await anna.enter(add('a')).sync()).status).toBe('offline');
    drive.fail = () => undefined;
    const second = save(cloud(), dig('bed'));
    drive.write(file.id, second, 'desktop');
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(cloud()).toBe(second);
    expect(anna.stored).toMatchObject({ uploads: [], replacedSave: false });
  });

  it.each([[[]], [[add('b')]]])('is reported when the desktop has gone on from the upload', async (more) => {
    const { drive, file, anna, cloud } = await race(plant('plum'));
    await expect(anna.enter(add('a')).sync({ diesAfter: 2 })).rejects.toThrow('closed');
    const later = save(cloud(), dig('bed'));
    drive.onRequest = () => {};
    drive.write(file.id, later, 'desktop');
    expect(await anna.enter(...more).sync()).toMatchObject({ status: 'ok', check: 'replaced', ops: [] });
    expect(cloud()).toBe(applyOps(later, more).text);
    expect(anna.stored.replacedSave).toBe(true);
  });

  it('comes back with the link to a new season, which has no time of its own', async () => {
    const link = (doc: Doc) => Object.assign(doc, { linked_seasons: [{ year: 2028 }] });
    const all = await garden(start);
    const linked = JSON.stringify(link(read(start)), null, 2);
    all.drive.onRequest = once('update', () => all.drive.write(all.file.id, linked, 'desktop'));
    expect(await all.anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', check: 'ok' });
    expect(all.cloud()).toBe(applyOps(linked, [add('a')]).text);
  });

  /** Nobody can tell that from another phone that has taken its entry out again. */
  it('comes back even if somebody puts an old version back by hand, but only once', async () => {
    const { drive, file, anna, cloud, saved } = await race(plant('plum'));
    await expect(anna.enter(add('a')).sync({ diesAfter: 2 })).rejects.toThrow('closed');
    drive.onRequest = () => {};
    drive.write(file.id, start, 'owner');
    expect(await anna.sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(cloud()).toBe(applyOps(saved, [add('a')]).text);
    drive.write(file.id, start, 'owner');
    expect(await anna.enter(add('b')).sync()).toMatchObject({ status: 'ok', check: 'ok', ops: [] });
    expect(cloud()).toBe(applyOps(start, [add('b')]).text);
  });

  it('goes back as it was when it comes from a newer desktop', async () => {
    const { drive, file, anna, cloud } = await garden(start);
    const newer = save(start, plant('plum')).replace('"1.5"', '"9.0"');
    drive.onRequest = once('update', () => drive.write(file.id, newer, 'desktop'));
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'newer', ops: [add('a')] });
    expect(cloud()).toBe(newer);
  });
});

it('changes nothing but the harvest in a real plan, whoever writes in between', async () => {
  const original = readFileSync('tests/fixtures/plans/family-garden.ogp', 'utf8');
  const bed = 'fab87235-87bd-4d6a-9270-6754e18cc663';
  const drive = new FakeDrive();
  const file = drive.addFile('Garten.ogp', original, { anna: 'writer', ben: 'writer' });
  const anna = new Phone(drive, 'anna', file.id);
  await anna.sync();
  const [a, b] = [add('a', 1, bed), add('b', 2, bed)];
  const bens = applyOps(original, [b]).text;
  drive.onRequest = once('update', () => drive.write(file.id, bens, 'ben'));
  expect(await anna.enter(a).sync()).toMatchObject({ status: 'ok', ops: [], check: 'ok' });
  // Letter for letter what the two entries alone make of the file.
  expect(drive.text(file.id) === applyOps(original, [a, b]).text).toBe(true);
});

// -- decisions for the user ----------------------------------------------------------------

it('leaves two changes to one entry to the user; everything else goes through', async () => {
  const { anna, ben, cloud } = await garden(applyOps(EMPTY, [add('x')]).text);
  await ben.enter(edit('x', 1, 5)).sync();
  const outcome = await anna.enter(edit('x', 1, 9), add('a')).sync();
  expect(outcome).toMatchObject({ status: 'ok', ops: [edit('x', 1, 9)] });
  expect(quantityIn(cloud(), 'x')).toBe(5);
  expect(idsIn(cloud())).toContain('a');
  expect(outcome.written.map((item) => item.id)).toEqual(['a']);
});

describe('what the desktop has overwritten', () => {
  /** The desktop had the plan open all along. */
  const overwrite = async (first: Op[], then: Op[]) => {
    const all = await garden();
    if (first.length) await all.anna.enter(...first).sync();
    const opened = all.cloud();
    await all.anna.enter(...then).sync();
    expect(all.anna.undone).toEqual([]);
    all.drive.write(all.file.id, save(opened, plant('apple')), 'desktop');
    await all.anna.sync();
    return all;
  };

  it('notices troubles and notes, too', async () => {
    const trouble: Op = {
      kind: 'trouble', type: 'add', opId: 't', targetId: 'bed',
      entry: { id: 't', date: '2027-07-10', what: 'pest', name: 'Läuse', severity: 'low', treatment: '', notes: '', resolved: false, photo: null },
    };
    const note: Op = {
      kind: 'note', type: 'add', opId: 'n', targetId: 'n',
      entry: { id: 'n', date: '2027-07-10', text: 'Hummeln', photo: null, x: 1, y: 2, pinId: 'pin' },
    };
    const { anna, cloud } = await overwrite([], [trouble, note]);
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(anna.undone.map(({ item }) => [item.kind, item.id])).toEqual([['trouble', 't'], ['note', 'n']]);
    await anna.enter(...anna.undone.map(redo)).sync();
    const { pest_disease_logs, garden_journal_notes } = JSON.parse(cloud());
    expect(pest_disease_logs.bed.records).toMatchObject([{ name: 'Läuse' }]);
    expect(garden_journal_notes.n).toMatchObject({ text: 'Hummeln' });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple', 'pin']);
    expect(anna.undone).toEqual([]);
  });

  it.each([
    ['a new entry', [], [add('a')], null, 1],
    ['a corrected entry', [add('a')], [edit('a', 1, 2)], 1, 2],
    ['an entry that is new and corrected', [], [add('a'), edit('a', 1, 2)], null, 2],
    ['a deleted entry', [add('a')], [remove('a')], 1, undefined],
  ] as const)('%s: noticed, and done again if wanted', async (_, first, then, found, wanted) => {
    const { anna, cloud } = await overwrite([...first], [...then]);
    expect(anna.undone.map(({ current }) => (current as HarvestEntry | null)?.quantity ?? null)).toEqual([found]);
    await anna.enter(...anna.undone.map(redo)).sync();
    expect(quantityIn(cloud(), 'a')).toBe(wanted);
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(anna.undone).toEqual([]);
  });

  it('is told from a change somebody made afterwards', async () => {
    const { anna, ben } = await garden();
    await anna.enter(add('a')).sync();
    await anna.enter(edit('a', 1, 2)).sync();
    await ben.sync();
    await ben.enter(edit('a', 2, 3)).sync();
    await anna.sync();
    expect(anna.undone).toEqual([]);
  });

  it('is not reported when this device itself went back to the old value', async () => {
    const { anna } = await garden();
    await anna.enter(add('a')).sync();
    await anna.enter(edit('a', 1, 2)).sync();
    anna.enter(edit('a', 2, 1));
    expect(anna.undone).toEqual([]);
    await anna.sync();
    expect(anna.undone).toEqual([]);
  });

  it("carries the species, also of somebody else's entry", async () => {
    const { drive, file, anna } = await garden(applyOps(EMPTY, [add('x')]).text);
    await anna.enter(edit('x', 1, 2)).sync();
    drive.write(file.id, save(EMPTY), 'desktop');
    await anna.sync();
    expect(anna.undone.map(redo)).toMatchObject([
      { type: 'add', speciesKey: 'daucus carota', entry: { id: 'x', quantity: 2 } },
    ]);
  });

  it('is remembered for 120 days, and 200 at most', async () => {
    const { anna } = await garden();
    await anna.enter(add('old')).sync({ now: new Date('2027-01-01T00:00:00Z') });
    await anna.enter(...Array.from({ length: 205 }, (_, i) => add(`n${i}`))).sync();
    expect(anna.stored.written).toHaveLength(200);
    expect(anna.stored.written[0]?.id).toBe('n5');
    await anna.enter(add('later')).sync({ now: new Date('2027-12-01T00:00:00Z') });
    expect(anna.stored.written.map((item) => item.id)).toEqual(['later']);
  });
});

// -- every order of events -------------------------------------------------------------

/** Small and good enough: the same seed gives the same course of events. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RUNS = Number(process.env.SYNC_RUNS ?? 200);

describe('devices and a desktop that save at the same time', () => {
  /** Every request waits twice for its turn; chance decides who goes next. */
  async function play(seed: number, devices: number, trouble: boolean, lag: boolean) {
    const random = mulberry32(seed);
    const drive = new FakeDrive();
    const users = Array.from({ length: devices }, (_, i) => `user${i}`);
    const rights = Object.fromEntries(users.map((user) => [user, 'writer' as const]));
    const file = drive.addFile('Garten.ogp', EMPTY, rights);
    const waiting: (() => void)[] = [];
    drive.onRequest = drive.onAnswer = ({ kind }) => {
      if (lag && kind === 'revisions' && random() < 0.2) drive.revisionLag = Math.floor(random() * 6);
      return new Promise<void>((next) => waiting.push(next));
    };
    if (trouble) {
      drive.fail = () => (random() < 0.04 ? (random() < 0.7 ? 'after' : 'before') : undefined);
    }

    const phones = users.map((user) => new Phone(drive, user, file.id));
    const decided = new Set<string>();
    let isCalm = false;
    const syncUntil = async (phone: Phone, isDone: () => boolean) => {
      for (let tries = 0; !isDone(); tries++) {
        if (tries > 30 && isCalm) throw new Error(`seed ${seed}: ${phone.user} never finishes`);
        if (tries > 30) return;
        const diesAfter =
          trouble && !isCalm && random() < 0.15 ? Math.floor(random() * 7) : undefined;
        try {
          const { status, ops } = await phone.sync({ diesAfter });
          // Asked about a conflict, these users let the other change stand.
          if (status === 'ok' && ops.length) {
            for (const op of ops) decided.add(recordId(op));
            phone.stored = { ...phone.stored, ops: [] };
          }
        } catch (error) {
          if ((error as Error).message !== 'closed') throw error;
        }
      }
    };
    const settled = (phone: Phone) => () => !phone.stored.ops.length && !phone.stored.uploads.length;
    let running = devices;
    const live = async (phone: Phone) => {
      await syncUntil(phone, () => phone.stored.base !== null);
      for (let i = 0; i < 3; i++) {
        const id = `${phone.user}-${i}`;
        phone.enter(add(id));
        if (random() < 0.7) await syncUntil(phone, settled(phone));
        if (random() < 0.5) phone.enter(random() < 0.7 ? edit(id, 1, 2) : remove(id));
        await syncUntil(phone, settled(phone));
      }
      running--;
    };

    // Somebody at a desktop that opens the plan now and then, and saves what it has open.
    let opened = EMPTY;
    let latest = EMPTY;
    /** Each save with all those that its content goes back to. */
    const history = new Map([[desktopSave(EMPTY), new Set([desktopSave(EMPTY)])]]);
    const work = () => {
      if (random() < 0.5) opened = drive.text(file.id);
      const id = `plant-${saves}`;
      const change = [
        plant(id),
        plant(id),
        (doc: Doc) => doc.objects.splice(Math.floor(random() * doc.objects.length), 1),
        (doc: Doc) => (doc.objects = [{ item_id: `group-${id}`, children: doc.objects }]),
      ][Math.floor(random() * 4)];
      const from = history.get(desktopSave(opened));
      latest = opened = save(opened, change);
      history.set(desktopSave(latest), new Set([...(from ?? []), desktopSave(latest)]));
      drive.write(file.id, latest, 'desktop');
    };

    let hasFailed = false;
    const lives = Promise.all(phones.map(live));
    lives.catch(() => (hasFailed = true));
    while (running && !hasFailed) {
      // Chance decides only once every device stands in line: that keeps a seed repeatable.
      await new Promise((resolve) => setImmediate(resolve));
      if (waiting.length < running) continue;
      waiting.splice(Math.floor(random() * waiting.length), 1)[0]?.();
      if (random() < 0.03) work();
    }
    await lives;
    drive.onRequest = drive.onAnswer = () => {};
    drive.fail = () => undefined;
    drive.revisionLag = 0;
    isCalm = true;
    for (const phone of phones) await syncUntil(phone, settled(phone));
    for (const phone of phones) await phone.sync();
    const kept = history.get(desktopSave(latest));
    const lost = [...history.keys()].filter((name) => !kept?.has(name));
    return { text: drive.text(file.id), phones, latest, decided, lost };
  }

  it.each([
    ['two phones', 2, false, false],
    ['three phones', 3, false, false],
    ['two phones and a revision list that trails behind', 2, false, true],
    ['two phones with all that, a bad network, and closed at any moment', 2, true, true],
  ] as const)(`${RUNS} times %s: the last layout stands, and nothing is lost in silence`, async (_, devices, trouble, lag) => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const { text, phones, latest, decided, lost } = await play(seed, devices, trouble, lag);
      // The layout is that of the last desktop save: nothing lost, doubled or brought back.
      expect(read(text).objects, `seed ${seed}`).toEqual(read(latest).objects);
      expect(desktopSave(text), `seed ${seed}`).toBe(desktopSave(latest));
      // A save that the desktop itself has not gone on from was replaced by a phone.
      const isReported = phones.some(({ stored }) => stored.replacedSave);
      expect(isReported || !lost.length, `seed ${seed}: ${lost} lost in silence`).toBe(true);

      const ids = idsIn(text);
      expect(new Set(ids).size, `seed ${seed}: entries twice`).toBe(ids.length);
      for (const { stored, undone, user } of phones) {
        for (const { id, entry: wanted } of stored.written) {
          const found = entriesIn(text).find((e) => e.id === id);
          const isThere = wanted ? !!found && sameEntry(undefined, { ...entry(id), ...found }, wanted) : !found;
          const isKnown = isThere || decided.has(id) || undone.some(({ item }) => item.id === id);
          expect(isKnown, `seed ${seed}: ${user} knows nothing of ${id}`).toBe(true);
        }
      }
    }
  }, 60_000);
});
