import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { entriesOf } from '../src/core/harvest';
import type { HarvestEntry, HarvestOp } from '../src/core/types';
import { PlanDb, type StoredPlan } from '../src/store/db';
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

async function open(source: 'drive' | 'local', extra: Partial<StoredPlan> = {}) {
  const file = drive.addFile('g.ogp', text, { anna: 'writer' });
  const client = drive.client('anna');
  const key = `${source}:${source === 'drive' ? file.id : ''}${runs}`;
  const base = source === 'drive' ? await client.getMeta(file.id) : null;
  const plan = { ops: [], written: [], openedAt: '2027-07-10T00:00:00Z', unsaved: false };
  await db.put({ key, name: 'g.ogp', source, baseText: text, base, ...plan, ...extra });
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
    expect(session.get().status).toBe('read-only');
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
});
