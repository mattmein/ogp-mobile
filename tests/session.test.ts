import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOps } from '../src/core/changes';
import { entriesOf } from '../src/core/harvest';
import type { HarvestEntry, HarvestOp } from '../src/core/types';
import { PlanDb, StoreError } from '../src/store/db';
import { PlanSession } from '../src/store/session';
import { FakeDrive } from './support/fakeDrive';

const text = readFileSync('tests/fixtures/plans/balcony.ogp', 'utf8');
const target = (JSON.parse(text).objects as { item_id: string; object_type: string }[]).find(
  (o) => o.object_type === 'PERENNIAL',
)?.item_id as string;

const entry = (id: string, quantity = 1): HarvestEntry => ({
  id,
  date: '2027-07-10',
  quantity,
  unit: 'kg',
  quality: '',
  notes: '',
  journalNoteId: `${id}-note`,
});
const add = (id: string, quantity = 1): HarvestOp => ({
  type: 'add',
  opId: `op-${id}`,
  targetId: target,
  speciesKey: 'k',
  speciesName: 'S',
  entry: entry(id, quantity),
  noteText: 'n',
});
const edit = (id: string, from: number, to: number): HarvestOp => ({
  type: 'edit',
  opId: `op-${id}-${from}-${to}`,
  targetId: target,
  entry: entry(id, to),
  noteText: 'n',
  base: entry(id, from),
});

let db: PlanDb;
let drive: FakeDrive;
let signedIn: boolean;
let runs = 0;

beforeEach(() => {
  runs += 1;
  db = new PlanDb();
  drive = new FakeDrive();
  signedIn = true;
});

async function open(source: 'drive' | 'local') {
  const file = drive.addFile('g.ogp', text, { anna: 'writer' });
  const client = drive.client('anna');
  const key = `${source}:${source === 'drive' ? file.id : ''}${runs}`;
  const base = source === 'drive' ? await client.getMeta(file.id) : null;
  const plan = {
    ops: [],
    uploads: [],
    replacedSave: false,
    written: [],
    openedAt: '2027-07-10T00:00:00Z',
    unsaved: false,
  };
  await db.put({ key, name: 'g.ogp', source, baseText: text, base, ...plan });
  const session = await PlanSession.open(key, { db, drive: client, hasToken: () => signedIn });
  if (!session) throw new Error('not stored');
  return { session, file, key };
}
const ids = (harvestLogs: Record<string, unknown>) =>
  entriesOf(harvestLogs, [target]).map((row) => row.entry.id);
const own = (list: string[]) => list.filter((id) => /^[a-z]$/.test(id)).sort();

describe('a plan from the device', () => {
  it('writes into its copy, and never calls Google', async () => {
    const { session, key } = await open('local');
    drive.log.length = 0;
    await session.record(add('a'));
    const stored = await db.get(key);
    expect(stored).toMatchObject({ ops: [], unsaved: true });
    expect(own(ids(JSON.parse(stored?.baseText ?? '').harvest_logs))).toEqual(['a']);
    expect(session.exportText()).toBe(stored?.baseText);
    await session.markExported();
    expect(session.get().stored.unsaved).toBe(false);
    expect(drive.log).toEqual([]);
  });
});

describe('a shared plan', () => {
  it('shows an entry at once and keeps it until the cloud has it', async () => {
    signedIn = false;
    const { session, file, key } = await open('drive');
    await session.record(add('a'));
    await session.sync();
    expect(session.get().status).toBe('auth');
    expect(own(ids(session.get().plan.harvestLogs))).toEqual(['a']);
    expect((await db.get(key))?.ops).toHaveLength(1);

    signedIn = true;
    await session.sync();
    expect(session.get()).toMatchObject({ status: 'ok', stored: { ops: [] } });
    expect(own(ids(JSON.parse(drive.text(file.id)).harvest_logs))).toEqual(['a']);
  });

  it('does not lose an entry made while an upload runs', async () => {
    const { session, file } = await open('drive');
    let second: Promise<void> | null = null;
    drive.onRequest = (request) => {
      if (request.kind === 'update') second ??= session.record(add('b', 2));
    };
    await session.record(add('a'));
    await session.sync();
    await second;
    await session.sync();
    expect(own(ids(JSON.parse(drive.text(file.id)).harvest_logs))).toEqual(['a', 'b']);
    expect(session.get().stored.ops).toEqual([]);
  });

  it('shows a plan of a newer desktop, and lets the entries wait', async () => {
    signedIn = false;
    const { session, file, key } = await open('drive');
    await session.record(add('a'));
    drive.write(file.id, text.replace(/"version": "1\.\d"/, '"version": "9.0"'), 'anna');
    signedIn = true;
    await session.sync();
    expect(session.get().status).toBe('newer');
    expect(session.get().plan.readOnly).toBe(true);
    expect(session.get().stored.ops).toHaveLength(1);
    const again = await PlanSession.open(key, { db, drive: drive.client('anna') });
    expect(again?.get().plan.readOnly).toBe(true);
  });

  it('keeps everything when the file is no plan any more', async () => {
    const { session, file } = await open('drive');
    drive.write(file.id, 'broken', 'anna');
    await session.record(add('a'));
    await session.sync();
    expect(session.get().status).toBe('failed');
    expect(session.get().stored).toMatchObject({ baseText: text, ops: [{ opId: 'op-a' }] });
    expect(drive.text(file.id)).toBe('broken');
  });

  it('opens again after the file was no plan for a while', async () => {
    const { session, file, key } = await open('drive');
    drive.write(file.id, 'broken', 'anna');
    await session.sync();
    const again = await PlanSession.open(key, { db, drive: drive.client('anna'), hasToken: () => true });
    drive.write(file.id, text, 'anna');
    await again?.sync();
    expect(again?.get().status).toBe('ok');
  });

  it('says "not double-checked" until it is, also after the app was closed', async () => {
    const { session, file, key } = await open('drive');
    drive.fail = ({ kind }) => (kind === 'revisions' ? { status: 403 } : undefined);
    await session.record(add('a'));
    await session.sync();
    expect(session.get()).toMatchObject({ status: 'unverified', stored: { ops: [] } });
    const again = await PlanSession.open(key, { db, drive: drive.client('anna'), hasToken: () => true });
    await again?.sync();
    expect(again?.get().status).toBe('unverified');
    drive.fail = () => undefined;
    await again?.sync();
    expect(again?.get()).toMatchObject({ status: 'ok', stored: { uploads: [] } });
    expect(file.revisions).toHaveLength(2);
  });

  it('says so when the device is too full to note down an upload', async () => {
    const { session, file } = await open('drive');
    signedIn = false;
    await session.record(add('a'));
    signedIn = true;
    vi.spyOn(db, 'update').mockRejectedValue(new StoreError('full'));
    await session.sync();
    expect(session.get().status).toBe('device-full');
    expect(file.revisions).toHaveLength(1);
  });
});

describe('a run that ends late', () => {
  /** The first request hangs until it is let go, and fails then. */
  const hang = () => {
    let release = () => {};
    const held = new Promise<void>((next) => (release = next));
    let isFirst = true;
    drive.fail = () => (isFirst ? 'before' : undefined);
    drive.onRequest = () => {
      if (!isFirst) return undefined;
      isFirst = false;
      return held;
    };
    return () => release();
  };

  it('does not bring back an entry that was deleted meanwhile', async () => {
    const { session, file, key } = await open('drive');
    const release = hang();
    const late = session.record(add('a')).then(() => session.sync());
    await vi.waitFor(() => expect(drive.log.length).toBeGreaterThan(1));
    const again = await PlanSession.open(key, { db, drive: drive.client('anna'), hasToken: () => true });
    if (!again) throw new Error('not stored');
    await again.record({ type: 'delete', opId: 'op-delete', targetId: target, base: entry('a') });
    release();
    await late;
    await again.sync();
    await session.sync();
    expect(own(ids(JSON.parse(drive.text(file.id)).harvest_logs))).toEqual([]);
    expect((await db.get(key))?.ops).toEqual([]);
  });

  it('leaves what another tab has noted down', async () => {
    const { session, key } = await open('drive');
    const other = await PlanSession.open(key, { db, drive: drive.client('anna'), hasToken: () => true });
    await Promise.all([session.record(add('a')), other?.record(add('b'))]);
    await Promise.all([session.sync(), other?.sync()]);
    const stored = await db.get(key);
    expect(stored?.ops).toEqual([]);
    expect(stored?.written.map((item) => item.id).sort()).toEqual(['a', 'b']);
  });
});

describe('two changes to one entry', () => {
  const contested = async (theirs: HarvestOp) => {
    const all = await open('drive');
    await all.session.record(add('a'));
    await all.session.sync();
    drive.write(all.file.id, applyOps(drive.text(all.file.id), [theirs]).text, 'ben');
    signedIn = false;
    await all.session.record(edit('a', 1, 2));
    await all.session.record(edit('a', 2, 3));
    signedIn = true;
    await all.session.sync();
    signedIn = false; // the token has run out before the user decides
    const quantities = () =>
      entriesOf(JSON.parse(drive.text(all.file.id)).harvest_logs ?? {}, [target])
        .filter(({ entry: e }) => e.id === 'a')
        .map(({ entry: e }) => e.quantity);
    return { ...all, quantities };
  };

  it('are one question, and the answer survives until the next sign-in', async () => {
    const { session, key, quantities } = await contested(edit('a', 1, 8));
    const [conflict, ...more] = session.get().conflicts;
    expect(more).toEqual([]);
    expect(conflict).toMatchObject({ op: { entry: { quantity: 3 } }, current: { quantity: 8 } });
    if (conflict) await session.resolve(conflict, 'mine');
    expect(session.get().conflicts).toEqual([]);
    const again = await PlanSession.open(key, { db, drive: drive.client('anna'), hasToken: () => true });
    await again?.sync();
    expect(again?.get()).toMatchObject({ status: 'ok', stored: { ops: [] } });
    expect(quantities()).toEqual([3]);
  });

  it('can end with theirs', async () => {
    const { session, quantities } = await contested(edit('a', 1, 8));
    const [conflict] = session.get().conflicts;
    if (conflict) await session.resolve(conflict, 'theirs');
    expect(session.get()).toMatchObject({ conflicts: [], undone: [], stored: { ops: [] } });
    expect(quantities()).toEqual([8]);
  });

  it('can end with their deletion, without a second question', async () => {
    const theirs: HarvestOp = { type: 'delete', opId: 'x', targetId: target, base: entry('a') };
    const { session, quantities } = await contested(theirs);
    const [conflict] = session.get().conflicts;
    if (conflict) await session.resolve(conflict, 'theirs');
    signedIn = true;
    await session.sync();
    expect(session.get()).toMatchObject({ status: 'ok', conflicts: [], undone: [] });
    expect(quantities()).toEqual([]);
  });

  it('can bring an entry back that they have deleted', async () => {
    const { session, quantities } = await contested({
      type: 'delete',
      opId: 'x',
      targetId: target,
      base: entry('a'),
    });
    expect(quantities()).toEqual([]);
    const [conflict] = session.get().conflicts;
    expect(conflict?.current).toBeNull();
    if (conflict) await session.resolve(conflict, 'mine');
    signedIn = true;
    await session.sync();
    expect(quantities()).toEqual([3]);
  });
});

it('offers what the desktop has overwritten, once', async () => {
  const { session, file } = await open('drive');
  await session.record(add('a'));
  await session.sync();
  drive.write(file.id, text, 'anna');
  await session.sync();
  const [undone] = session.get().undone;
  expect(undone).toMatchObject({ item: { id: 'a' }, current: null });
  if (undone) await session.settle(undone, false);
  await session.sync();
  expect(session.get().undone).toEqual([]);
  expect(drive.text(file.id)).toBe(text);
});
