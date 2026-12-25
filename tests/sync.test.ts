import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findMissing,
  putBack,
  syncPlan,
  type ApplyOps,
  type SyncDrive,
  type SyncOutcome,
} from '../src/cloud/sync';
import { applyOps as realApplyOps } from '../src/core/harvest';
import type { HarvestEntry, HarvestOp } from '../src/core/types';
import type { StoredPlan } from '../src/store/db';
import { FakeDrive, type FakeRequest } from './support/fakeDrive';

// -- a small plan and small operations -----------------------------------------------

interface Doc {
  objects: { item_id: string; x?: number }[];
  harvest_logs: Record<string, { species_key?: string; records: HarvestEntry[] }>;
}
const read = (text: string) => JSON.parse(text) as Doc;
const write = (doc: Doc) => JSON.stringify(doc, null, 2);
const EMPTY = write({ objects: [{ item_id: 'bed', x: 1 }], harvest_logs: {} });
const NOW = new Date('2027-07-01T10:00:00Z');

/** The contract of core/harvest.applyOps without its care for the desktop's format. */
const applyOps: ApplyOps = (text, ops, _now, { force } = {}) => {
  const doc = read(text);
  const results = ops.map((op) => {
    const log = (doc.harvest_logs[op.targetId] ??= { records: [] });
    const id = op.type === 'delete' ? op.base.id : op.entry.id;
    const at = log.records.findIndex((record) => record.id === id);
    const current = log.records[at] ?? null;
    const { opId } = op;
    const done =
      op.type === 'delete' ? !current : current && (op.type === 'add' || same(current, op.entry));
    if (done) return { opId, outcome: 'already' as const };
    if (op.type !== 'add' && !same(current, op.base) && !force?.has(opId)) {
      return { opId, outcome: 'conflict' as const, current };
    }
    if (op.type === 'delete') log.records.splice(at, 1);
    else if (current) log.records[at] = op.entry;
    else log.records.push(op.entry);
    return { opId, outcome: 'applied' as const };
  });
  return { text: results.some((r) => r.outcome === 'applied') ? write(doc) : text, results };
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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

const idsIn = (text: string): string[] =>
  Object.values(read(text).harvest_logs).flatMap((log) => log.records.map((record) => record.id));
const quantityIn = (text: string, id: string) =>
  Object.values(read(text).harvest_logs)
    .flatMap((log) => log.records)
    .find((record) => record.id === id)?.quantity;
/** What a gardener at the desktop does, on top of the given content. */
const plantAt = (text: string, item_id: string): string => {
  const doc = read(text);
  doc.objects.push({ item_id });
  return write(doc);
};
const itemsIn = (text: string) => read(text).objects.map((object) => object.item_id);

/** One device: keeps what it is told to keep, as store/session does. */
class Phone {
  stored: StoredPlan;
  constructor(
    readonly drive: FakeDrive,
    readonly user: string,
    readonly fileId: string,
    readonly apply: ApplyOps = applyOps,
  ) {
    this.stored = {
      key: `drive:${fileId}`,
      name: 'Garten.ogp',
      source: 'drive',
      baseText: '',
      base: null,
      ops: [],
      written: [],
      openedAt: NOW.toISOString(),
      unsaved: false,
    };
  }

  enter(...ops: HarvestOp[]): this {
    this.stored = { ...this.stored, ops: [...this.stored.ops, ...ops] };
    return this;
  }

  /** `diesAfter`: the app is closed after so many answers; nothing it knew is kept. */
  async sync(options: { force?: string[]; now?: Date; diesAfter?: number } = {}): Promise<SyncOutcome> {
    const client = this.drive.client(this.user);
    let left = options.diesAfter ?? Infinity;
    let die: (error: Error) => void = () => {};
    const death = new Promise<never>((_, reject) => (die = reject));
    const alive = <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        if (left-- > 0) return call(...args);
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
        applyOps: this.apply,
        now: () => options.now ?? NOW,
        force: new Set(options.force),
        sleep: async (ms) => void this.drive.sleeps.push(ms),
      }),
    ]);
    const { text, base, ops, written } = outcome;
    this.stored = { ...this.stored, baseText: text, base, ops, written };
    return outcome;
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
    expect(outcome).toMatchObject({ status: 'ok', verified: true, ops: [], conflicts: [] });
    expect(outcome.lastChangedBy).toBe('anna');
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
    drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop');
    const outcome = await anna.sync();
    expect(itemsIn(outcome.text)).toEqual(['bed', 'apple']);
    expect(outcome).toMatchObject({ lastChangedBy: 'desktop', base: { id: file.id } });
  });

  it('keeps a layout change made since the plan was opened', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop');
    await anna.enter(add('a')).sync();
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it('downloads again when the file changes during the download', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop');
    drive.onAnswer = once('download', () => drive.write(file.id, plantAt(cloud(), 'pear'), 'desktop'));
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
      drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop'),
    );
    const outcome = await anna.enter(add('a')).sync();
    expect(outcome).toMatchObject({ status: 'ok', verified: true, ops: [] });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });

  it('is brought back even if a third device has gone on from our upload', async () => {
    const { drive, file, anna, ben, cloud } = await garden();
    drive.onRequest = once('update', () =>
      drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop'),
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
    const stale = applyOps(cloud(), [add('b')], NOW).text;
    await anna.enter(add('a1')).sync();
    drive.onRequest = once('update', () => drive.write(file.id, stale, 'ben'));
    await anna.enter(add('a2')).sync();
    expect(idsIn(cloud()).sort()).toEqual(['a1', 'a2', 'b']);
  });

  it('does not take back an edit that a stale version has missed', async () => {
    const { drive, file, anna, cloud } = await garden(applyOps(EMPTY, [add('x')], NOW).text);
    const stale = applyOps(cloud(), [add('b')], NOW).text;
    await anna.enter(edit('x', 1, 2)).sync();
    drive.onRequest = once('update', () => drive.write(file.id, stale, 'ben'));
    await anna.enter(add('a')).sync();
    expect(idsIn(cloud()).sort()).toEqual(['a', 'b', 'x']);
    expect(quantityIn(cloud(), 'x')).toBe(2);
  });

  it('is brought back by the next run when the app was closed before the check', async () => {
    const { drive, file, anna, cloud } = await garden();
    drive.onRequest = once('update', () =>
      drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop'),
    );
    await expect(anna.enter(add('a')).sync({ diesAfter: 2 })).rejects.toThrow('closed');
    expect(itemsIn(cloud())).toEqual(['bed']);
    expect(anna.stored.ops).toHaveLength(1);
    expect(await anna.sync()).toMatchObject({ status: 'ok', verified: true, ops: [] });
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
    expect(idsIn(cloud())).toEqual(['a']);
  });
});

it('enters again what somebody overwrote right after the upload', async () => {
  const { drive, file, anna, cloud } = await garden();
  const stale = plantAt(cloud(), 'apple');
  drive.onAnswer = once('update', () => drive.write(file.id, stale, 'desktop'));
  const outcome = await anna.enter(add('a')).sync();
  expect(outcome).toMatchObject({ status: 'ok', verified: true, ops: [] });
  expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
  expect(idsIn(cloud())).toEqual(['a']);
});

it('gives up for now when others never stop writing', async () => {
  const { drive, file, anna, cloud } = await garden();
  let n = 0;
  const base = cloud();
  drive.onAnswer = ({ kind }) => {
    if (kind === 'update') drive.write(file.id, plantAt(base, `v${n++}`), 'desktop');
  };
  const outcome = await anna.enter(add('a')).sync();
  expect(outcome).toMatchObject({ status: 'busy', text: base });
  expect(outcome.ops).toHaveLength(1);
  expect(n).toBeLessThanOrEqual(5);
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
    expect(outcome).toMatchObject({ status: 'ok', verified: true, ops: [] });
    expect(idsIn(cloud())).toEqual(['a', 'b']);
    expect(drive.kinds().filter((kind) => kind === 'update')).toHaveLength(uploads);
    expect(file.revisions).toHaveLength(2);
  });

  it('is still checked for what it has overwritten', async () => {
    const { drive, file, anna, cloud } = await garden();
    let first = true;
    drive.onRequest = once('update', () =>
      drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop'),
    );
    drive.fail = ({ kind }) => {
      if (kind !== 'update' || !first) return undefined;
      first = false;
      return 'after';
    };
    expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', verified: true });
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
    expect(await anna.sync()).toMatchObject({ status: 'ok', verified: true, ops: [] });
    expect(idsIn(cloud())).toEqual(['a']);
    expect(file.revisions).toHaveLength(2);
    expect(anna.stored.written).toHaveLength(1);
  });
});

it('changes nothing but the harvest in a real plan, whoever writes in between', async () => {
  const original = readFileSync('tests/fixtures/plans/family-garden.ogp', 'utf8');
  const bed = 'fab87235-87bd-4d6a-9270-6754e18cc663';
  const drive = new FakeDrive();
  const file = drive.addFile('Garten.ogp', original, { anna: 'writer', ben: 'writer' });
  const anna = new Phone(drive, 'anna', file.id, realApplyOps);
  await anna.sync();
  const [a, b] = [add('a', 1, bed), add('b', 2, bed)];
  const bens = realApplyOps(original, [b], NOW).text;
  drive.onRequest = once('update', () => drive.write(file.id, bens, 'ben'));
  expect(await anna.enter(a).sync()).toMatchObject({ status: 'ok', ops: [], verified: true });
  // Letter for letter what the two entries alone make of the file.
  const both = realApplyOps(realApplyOps(original, [a], NOW).text, [b], NOW).text;
  expect(drive.text(file.id) === both).toBe(true);
  expect(idsIn(both)).toHaveLength(idsIn(original).length + 2);
});

it('waits for a revision list that trails behind', async () => {
  const { drive, anna } = await garden();
  drive.revisionLag = 1;
  expect(await anna.enter(add('a')).sync()).toMatchObject({ status: 'ok', verified: true });
  expect(drive.sleeps).toEqual([1000]);
  drive.revisionLag = 9;
  expect(await anna.enter(add('b')).sync()).toMatchObject({ status: 'ok', verified: false, ops: [] });
});

it('never writes into a file of a newer desktop, but shows it', async () => {
  const { drive, file, anna } = await garden();
  const newer = JSON.stringify({ version: '9.0', ...read(EMPTY) });
  drive.write(file.id, newer, 'desktop');
  const phone = new Phone(drive, 'anna', file.id, realApplyOps);
  phone.stored = anna.enter(add('a')).stored;
  expect(await phone.sync()).toMatchObject({ status: 'read-only', text: newer, ops: [add('a')] });
  expect(drive.kinds()).not.toContain('update');
});

it('leaves a file that is no plan alone', async () => {
  const { drive, file, anna } = await garden();
  drive.write(file.id, 'kein JSON', 'desktop');
  await expect(anna.enter(add('a')).sync()).rejects.toThrow();
  expect(anna.stored.baseText).toBe(EMPTY);
  expect(drive.kinds()).not.toContain('update');
});

it('says so when Google does not show the revisions', async () => {
  const { drive, anna, cloud } = await garden();
  drive.fail = ({ kind }) =>
    kind === 'revisions' ? { status: 403, reason: 'insufficientFilePermissions' } : undefined;
  const outcome = await anna.enter(add('a')).sync();
  expect(outcome).toMatchObject({ status: 'ok', verified: false, ops: [] });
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
    drive.write(file.id, plantAt(cloud(), 'apple'), 'desktop');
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

// -- decisions for the user ----------------------------------------------------------------

describe('two changes to the same entry', () => {
  const contested = async () => {
    const all = await garden(applyOps(EMPTY, [add('x')], NOW).text);
    await all.ben.enter(edit('x', 1, 5)).sync();
    all.anna.enter(edit('x', 1, 9), add('a'));
    return all;
  };

  it('are left to the user; everything else goes through', async () => {
    const { anna, cloud } = await contested();
    const outcome = await anna.sync();
    expect(outcome).toMatchObject({ status: 'ok', ops: [edit('x', 1, 9)] });
    expect(outcome.conflicts).toEqual([{ op: edit('x', 1, 9), current: entry('x', 5) }]);
    expect(quantityIn(cloud(), 'x')).toBe(5);
    expect(idsIn(cloud())).toContain('a');
    expect(outcome.written.map((item) => item.op.entry.id)).toEqual(['a']);
  });

  it('go through when the user insists', async () => {
    const { anna, cloud } = await contested();
    await anna.sync();
    expect(await anna.sync({ force: ['edit-x-9'] })).toMatchObject({ ops: [], conflicts: [] });
    expect(quantityIn(cloud(), 'x')).toBe(9);
  });
});

const missingAt = ({ stored }: Phone) =>
  findMissing(stored.written, new Set(idsIn(stored.baseText)));

describe('entries the desktop has overwritten', () => {
  it('are noticed at the next sync and can be entered again', async () => {
    const { drive, file, anna, cloud } = await garden();
    const openOnDesktop = cloud();
    await anna.enter(add('a')).sync();
    expect(missingAt(anna)).toEqual([]);
    drive.write(file.id, plantAt(openOnDesktop, 'apple'), 'desktop');
    await anna.sync();
    expect(missingAt(anna)).toEqual([add('a')]);
    await anna.enter(...missingAt(anna)).sync();
    expect(missingAt(anna)).toEqual([]);
    expect(idsIn(cloud())).toEqual(['a']);
    expect(itemsIn(cloud())).toEqual(['bed', 'apple']);
  });

  it('are remembered as they were last edited', async () => {
    const { drive, file, anna } = await garden();
    await anna.enter(add('a')).sync();
    await anna.enter(edit('a', 1, 2)).sync();
    drive.write(file.id, EMPTY, 'desktop');
    await anna.sync();
    expect(missingAt(anna)).toMatchObject([
      { type: 'add', entry: entry('a', 2), speciesName: 'Karotte' },
    ]);
  });

  it("carry the species when only somebody else's entry was edited", async () => {
    const doc = read(applyOps(EMPTY, [add('x')], NOW).text);
    doc.harvest_logs.bed!.species_key = 'daucus carota';
    const { drive, file, anna } = await garden(write(doc));
    await anna.enter(edit('x', 1, 2)).sync();
    drive.write(file.id, EMPTY, 'desktop');
    await anna.sync();
    expect(missingAt(anna)).toMatchObject([
      { type: 'add', speciesKey: 'daucus carota', entry: { id: 'x', quantity: 2 } },
    ]);
  });

  it('are not missed when this device deleted them', async () => {
    const { anna } = await garden();
    await anna.enter(add('a')).sync();
    await anna.enter(remove('a')).sync();
    expect(anna.stored.written).toEqual([]);
    expect(missingAt(anna)).toEqual([]);
  });

  it('are remembered for 120 days, and 200 at most', async () => {
    const { anna } = await garden();
    await anna.enter(add('old')).sync({ now: new Date('2027-01-01T00:00:00Z') });
    await anna.enter(...Array.from({ length: 205 }, (_, i) => add(`n${i}`))).sync();
    expect(anna.stored.written).toHaveLength(200);
    expect(anna.stored.written[0]?.op.entry.id).toBe('n5');
    await anna.enter(add('later')).sync({ now: new Date('2027-12-01T00:00:00Z') });
    expect(anna.stored.written.map((item) => item.op.entry.id)).toEqual(['later']);
  });
});

describe('putBack', () => {
  const merge = (history: unknown[], theirs: unknown, ours: unknown) =>
    JSON.parse(
      putBack(history.map((v) => JSON.stringify(v)), JSON.stringify(theirs), JSON.stringify(ours)),
    );

  it('adds what they changed, keeps what we changed and takes nothing away', () => {
    const base = { a: 1, b: 1, list: [{ id: 'x', n: 1 }, { id: 'y', n: 1 }] };
    const theirs = { a: 2, b: 1, list: [{ id: 'x', n: 2 }, { id: 'z', n: 1 }], c: 1 };
    const ours = { a: 1, b: 2, list: [{ id: 'x', n: 1, m: 1 }, { id: 'y', n: 1 }, { id: 'w' }] };
    expect(merge([base], theirs, ours)).toEqual({
      a: 2,
      b: 2,
      c: 1,
      list: [{ id: 'x', n: 2, m: 1 }, { id: 'y', n: 1 }, { id: 'w' }, { id: 'z', n: 1 }],
    });
  });

  it('tells a version that missed a change from one that has put it back', () => {
    expect(merge([{ n: 1 }, { n: 2 }], { n: 1 }, { n: 2 })).toEqual({ n: 2 });
    expect(merge([{ n: 1 }, { n: 2 }, { n: 1 }], { n: 2 }, { n: 1 })).toEqual({ n: 2 });
  });

  it('returns our very text when they add nothing', () => {
    const ours = '{"n": 1.0,\n "a": [1, 2]}';
    expect(putBack(['{"n": 1.0}'], '{"a":[1,2],"n":1.0}', ours)).toBe(ours);
  });

  it('keeps numbers as they are written', () => {
    expect(putBack(['{"x":2400.0}'], '{"x":2400.0,"y":1.50}', '{"x":2400.0,"z":0}')).toBe(
      '{\n  "x": 2400.0,\n  "z": 0,\n  "y": 1.50\n}',
    );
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

const RUNS = Number(process.env.SYNC_RUNS ?? 150);

describe.each([
  ['a stand-in for applyOps', applyOps],
  ['core/harvest', realApplyOps],
] as const)('devices that write at the same time, with %s', (_, apply) => {
  /** Every request waits twice for its turn; chance decides who goes next. */
  async function play(seed: number, devices: number, trouble: boolean) {
    const random = mulberry32(seed);
    const drive = new FakeDrive();
    const users = Array.from({ length: devices }, (_, i) => `user${i}`);
    const file = drive.addFile(
      'Garten.ogp',
      EMPTY,
      Object.fromEntries(users.map((user) => [user, 'writer'])),
    );
    const waiting: (() => void)[] = [];
    drive.onRequest = drive.onAnswer = () => new Promise<void>((next) => waiting.push(next));
    if (trouble) {
      drive.fail = () => (random() < 0.04 ? (random() < 0.7 ? 'after' : 'before') : undefined);
    }

    const phones = users.map((user) => new Phone(drive, user, file.id, apply));
    const syncUntil = async (phone: Phone, done: () => boolean) => {
      let force: string[] = [];
      for (let tries = 0; !done(); tries++) {
        if (tries > 60) throw new Error(`seed ${seed}: ${phone.user} never finishes`);
        const diesAfter = trouble && random() < 0.15 ? Math.floor(random() * 7) : undefined;
        try {
          // Asked about a conflict, these users always insist.
          force = (await phone.sync({ diesAfter, force })).conflicts.map(({ op }) => op.opId);
        } catch (error) {
          if ((error as Error).message !== 'closed') throw error;
        }
      }
    };
    const entered: string[] = [];
    let running = devices;
    const live = async (phone: Phone) => {
      await syncUntil(phone, () => phone.stored.base !== null);
      for (let i = 0; i < 3; i++) {
        const id = `${phone.user}-${i}`;
        entered.push(id);
        const targetId = random() < 0.5 ? 'bed' : phone.user;
        phone.enter(add(id, 1, targetId));
        if (random() < 0.7) await syncUntil(phone, () => !phone.stored.ops.length);
        phone.enter({ ...edit(id, 1, 2), targetId });
        await syncUntil(phone, () => !phone.stored.ops.length);
      }
      running--;
    };

    const planted: string[] = [];
    let failed = false;
    const lives = Promise.all(phones.map(live));
    lives.catch(() => (failed = true));
    while (running && !failed) {
      // Chance decides only once every device stands in line: that keeps a seed repeatable.
      await new Promise((resolve) => setImmediate(resolve));
      if (waiting.length < running) continue;
      waiting.splice(Math.floor(random() * waiting.length), 1)[0]?.();
      if (random() < 0.03) {
        // Somebody at a desktop that has the newest version open.
        planted.push(`plant-${planted.length}`);
        drive.write(file.id, plantAt(drive.text(file.id), planted.at(-1) ?? ''), 'desktop');
      }
    }
    await lives;
    drive.onRequest = drive.onAnswer = () => {};
    drive.fail = () => undefined;
    return { cloud: () => drive.text(file.id), phones, entered: entered.sort(), planted };
  }

  /**
   * Whether an entry carries its last edit is NOT promised here. When many devices write
   * and repair within a few seconds, the short history may no longer show which of two
   * values is the newer one, and an edit can fall back to the value before it.
   */
  it.each([
    ['two phones', 2],
    ['three phones', 3],
  ] as const)(`${RUNS} times %s: no entry and no plant is lost or doubled`, async (_, devices) => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const { cloud, entered, planted } = await play(seed, devices, false);
      expect(idsIn(cloud()).sort(), `seed ${seed}`).toEqual(entered);
      expect(itemsIn(cloud()).sort(), `seed ${seed}`).toEqual(['bed', ...planted].sort());
    }
  }, 120_000);

  /**
   * A device that breaks off while it is putting back what it has overwritten cannot be
   * relied on to finish. The device that wrote the entry still notices.
   */
  it(`${RUNS} times with a bad network and apps closed at any moment: every entry is there once, or missed`, async () => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const { cloud, phones, entered } = await play(seed, 2, true);
      for (const phone of phones) {
        await phone.sync();
        await phone.enter(...missingAt(phone)).sync();
      }
      expect(idsIn(cloud()).sort(), `seed ${seed}`).toEqual(entered);
    }
  }, 120_000);
});
