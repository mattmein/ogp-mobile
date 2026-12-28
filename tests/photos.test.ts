import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { splitPath } from '../src/cloud/photos';
import { applyOps } from '../src/core/changes';
import type { NoteOp, TroubleEntry, TroubleOp } from '../src/core/types';
import { PlanDb } from '../src/store/db';
import { PlanSession } from '../src/store/session';
import { FakeDrive, type FakeFile } from './support/fakeDrive';

const text = readFileSync('tests/fixtures/plans/balcony.ogp', 'utf8');
const target = (JSON.parse(text).objects as { item_id: string; object_type: string }[]).find(
  (o) => o.object_type === 'PERENNIAL',
)?.item_id as string;

const path = (name: string) => `pest_photos/${name}.jpg`;
const entry = (id: string, photo: string | null = path(id)): TroubleEntry => ({
  id, date: '2027-07-10', what: 'pest', name: id, severity: 'low', treatment: '', notes: '', resolved: false, photo,
});
const add = (id: string, photo?: string | null): TroubleOp => ({
  kind: 'trouble', type: 'add', opId: `op-${id}`, targetId: target, entry: entry(id, photo),
});
const picture = (name: string) => ({
  path: path(name),
  bytes: new Uint8Array([0xff, 0xd8, 0, 13, 10, 45, 45, name.charCodeAt(0), 0xff, 0xd9]).buffer,
});

let db: PlanDb;
let drive: FakeDrive;
let file: FakeFile;
let garden: FakeFile;
let runs = 0;
beforeEach(() => {
  runs += 1;
  db = new PlanDb();
  drive = new FakeDrive();
  file = drive.addFile('g.ogp', text, { anna: 'writer', ben: 'writer' });
  garden = drive.addFolder('Garten', 'folder', ['root'], { anna: 'writer', ben: 'writer' });
});

/** `device`: each has its own store. */
async function open(user = 'anna', device = 'phone') {
  const client = drive.client(user);
  const key = `drive:${runs}:${device}`;
  const base = await client.getMeta(file.id);
  await db.put({
    key, name: 'g.ogp', source: 'drive', baseText: await client.download(file.id), base,
    ops: [], uploads: [], replacedSave: false, written: [], openedAt: '2027-07-10T00:00:00Z', unsaved: false,
  });
  const session = await PlanSession.open(key, { db, drive: client, hasToken: () => true });
  if (!session) throw new Error('not stored');
  const enter = async (id: string) => {
    await session.record(add(id), picture(id));
    await session.sync();
  };
  const pick = (folder: FakeFile, wanted: 'garden' | 'pest_photos' = 'garden') => {
    folder.openToApp = true;
    return session.useFolder(wanted, folder);
  };
  return { session, key, enter, pick, waiting: () => session.get().stored.photos ?? [] };
}
const logs = () => JSON.parse(drive.text(file.id)).pest_disease_logs?.[target]?.records ?? [];
const bytesOf = (name: string) => {
  const found = [...drive.files.values()].find((f) => f.name === `${name}.jpg`);
  return found && [...(found.revisions[0]?.bytes ?? [])];
};
const count = (name: string) => [...drive.files.values()].filter((f) => f.name === name).length;

describe('the first photo', () => {
  it('waits for somebody to show the folder of the plan; the entry does not', async () => {
    const { session, enter, pick, waiting } = await open();
    await enter('a');
    expect(logs()).toMatchObject([{ id: 'a', photo_path: path('a') }]);
    expect(session.get()).toMatchObject({ status: 'ok', wanted: 'garden', stored: { ops: [] } });
    expect(waiting()).toEqual([path('a')]);

    expect(await pick(garden)).toBe('ok');
    expect(session.get()).toMatchObject({ status: 'ok', wanted: null });
    expect(waiting()).toEqual([]);
    expect(drive.tree('folder')).toEqual(['g.ogp', 'pest_photos/a.jpg']);
    expect(bytesOf('a')).toEqual([...new Uint8Array(picture('a').bytes)]);

    // From now on nobody is asked.
    await enter('b');
    expect(drive.tree('folder')).toEqual(['g.ogp', 'pest_photos/a.jpg', 'pest_photos/b.jpg']);
    expect(count('pest_photos')).toBe(1);
  });

  it('goes at once where Google lets the app write into the folder of the plan', async () => {
    garden.openToApp = true;
    const { session, enter } = await open();
    await enter('a');
    expect(session.get().wanted).toBeNull();
    expect(drive.tree('folder')).toContain('pest_photos/a.jpg');
  });

  it('says no to a folder the desktop would not look into', async () => {
    const { session, enter, pick, waiting } = await open();
    await enter('a');
    const other = drive.addFolder('Urlaub', 'holiday', ['root'], { anna: 'writer' });
    expect(await pick(other)).toBe('wrong');
    expect(session.get().wanted).toBe('garden');
    expect(waiting()).toHaveLength(1);
  });

  it('believes the choice when Google does not tell where the plan is', async () => {
    drive.tellsParents = false;
    const { enter, pick } = await open();
    await enter('a');
    expect(await pick(garden)).toBe('ok');
    expect(drive.tree('folder')).toContain('pest_photos/a.jpg');
  });

  it('asks again when the folder is for reading only', async () => {
    garden.rights.anna = 'reader';
    const { session, enter, pick } = await open();
    await enter('a');
    expect(await pick(garden)).toBe('closed');
    expect(session.get().wanted).toBe('garden');
    garden.rights.anna = 'writer';
    expect(await pick(garden)).toBe('ok');
  });
});

describe('photos that are there already', () => {
  /** The desktop has written an entry with a photo of its own. */
  const fromDesktop = () => {
    drive.write(file.id, applyOps(text, [add('d')]).text, 'desktop');
    const folder = drive.addFolder('pest_photos', 'made-by-desktop', ['folder'], { anna: 'writer', ben: 'writer' });
    drive.addFile('d.jpg', 'x', { anna: 'writer' }).openToApp = false;
    return folder;
  };

  it('asks for their folder instead of making a second one', async () => {
    const folder = fromDesktop();
    garden.openToApp = true;
    const { session, enter, pick } = await open();
    await enter('a');
    expect(session.get().wanted).toBe('pest_photos');
    expect(await pick(garden, 'pest_photos')).toBe('wrong');
    expect(await pick(folder, 'pest_photos')).toBe('ok');
    expect(count('pest_photos')).toBe(1);
    expect(drive.tree(folder.id)).toEqual(['a.jpg']);
  });

  it('makes one when somebody says that there is none', async () => {
    drive.write(file.id, applyOps(text, [add('d')]).text, 'desktop');
    garden.openToApp = true;
    const { session, enter } = await open();
    await enter('a');
    expect(await session.useFolder('pest_photos', null)).toBe('ok');
    expect(drive.tree('folder')).toContain('pest_photos/a.jpg');
  });

  it('says that it cannot show a photo of the desktop', async () => {
    fromDesktop();
    const { session } = await open();
    expect(await session.photo(path('d'))).toBeNull();
    expect(await session.photo('../secret.jpg')).toBeNull();
  });

  it('shares folder and photos between the devices of one account, not of two', async () => {
    const phone = await open('anna', 'phone');
    await phone.enter('a');
    await phone.pick(garden);
    const tablet = await open('anna', 'tablet');
    await tablet.enter('b');
    expect(tablet.session.get().wanted).toBeNull();
    const seen = await tablet.session.photo(path('a'));
    expect([...new Uint8Array((await seen?.arrayBuffer()) ?? new ArrayBuffer(0))]).toEqual(bytesOf('a'));

    garden.openToApp = false;
    const ben = await open('ben', 'other phone');
    await ben.enter('c');
    expect(ben.session.get().wanted).toBe('pest_photos');
    expect(await ben.session.photo(path('a'))).toBeNull();
    expect(count('pest_photos')).toBe(1);
  });
});

describe('when something goes wrong', () => {
  const ready = async () => {
    const all = await open();
    garden.openToApp = true;
    return all;
  };

  it('sends no photo twice when the answer gets lost', async () => {
    const { session, waiting } = await ready();
    let lost = 0;
    drive.fail = ({ kind }) => (kind === 'photo' && !lost++ ? 'after' : undefined);
    await session.record(add('a'), picture('a'));
    await session.sync();
    expect(lost).toBe(1); // the second run has found it
    expect(waiting()).toEqual([]);
    expect(count('a.jpg')).toBe(1);
  });

  it('keeps photos on the device while the storage in Drive is full', async () => {
    const { session, enter, waiting } = await ready();
    drive.fail = ({ kind }) => (kind === 'photo' ? { status: 403, reason: 'storageQuotaExceeded' } : undefined);
    await enter('a');
    expect(session.get()).toMatchObject({ status: 'full', wanted: null });
    expect(logs()).toHaveLength(1);
    expect(waiting()).toHaveLength(1);
    drive.fail = () => undefined;
    await session.sync();
    expect(waiting()).toEqual([]);
  });

  it('asks when somebody has deleted the folder with the photos', async () => {
    const { session, enter } = await ready();
    await enter('a');
    for (const f of drive.files.values()) if (f.name === 'pest_photos') f.trashed = true;
    await enter('b');
    expect(session.get().wanted).toBe('pest_photos');
    expect(await session.useFolder('pest_photos', null)).toBe('ok');
    expect(drive.tree('folder')).toEqual(['g.ogp', 'pest_photos/b.jpg']);
  });

  it('does not send a photo that was taken off its entry again', async () => {
    const { session, key, enter, waiting } = await open();
    await enter('a');
    const without: TroubleOp = {
      kind: 'trouble', type: 'edit', opId: 'x', targetId: target, base: entry('a'), entry: entry('a', null),
    };
    await session.record(without);
    await session.sync();
    expect(waiting()).toEqual([]);
    expect(session.get().wanted).toBeNull();
    expect(await db.photo(key, path('a'))).toBeNull();
    expect(logs()[0]).not.toHaveProperty('photo_path');
  });

  it.each([
    [true, ['g.ogp', 'pest_photos/a.jpg']],
    [false, ['g.ogp']],
  ])('keeps the photo of an entry that the desktop has overwritten; repeat it: %s', async (again, files) => {
    const { session, enter, pick, waiting } = await open();
    await enter('a');
    // The computer had the plan open all along.
    const plan = JSON.parse(text);
    plan.metadata.modified = '2027-07-10T12:00:00+00:00';
    drive.write(file.id, JSON.stringify(plan), 'desktop');
    await session.sync();
    const [undone] = session.get().undone;
    expect(undone?.item.id).toBe('a');
    expect(waiting()).toEqual([path('a')]);

    await session.settle(undone!, again);
    await session.sync();
    if (again) await pick(garden);
    expect(waiting()).toEqual([]);
    expect(logs()).toHaveLength(again ? 1 : 0);
    expect(drive.tree('folder')).toEqual(files);
  });

  it('keeps the photo of an entry in conflict', async () => {
    const { session, waiting } = await open();
    drive.write(file.id, applyOps(text, [add('a', null)]).text, 'desktop');
    await session.sync();
    const op: NoteOp | TroubleOp = {
      kind: 'trouble', type: 'edit', opId: 'x', targetId: target,
      base: { ...entry('a', null), severity: 'high' }, entry: entry('a'),
    };
    await session.record(op, picture('a'));
    await session.sync();
    expect(session.get().conflicts).toHaveLength(1);
    expect(waiting()).toHaveLength(1);
    garden.openToApp = true;
    for (const conflict of session.get().conflicts) await session.resolve(conflict, 'mine');
    await session.sync();
    expect(logs()).toMatchObject([{ photo_path: path('a') }]);
    expect(drive.tree('folder')).toContain('pest_photos/a.jpg');
  });

  it('shows a photo without a network from this device', async () => {
    const { session, enter } = await ready();
    await enter('a');
    drive.fail = () => 'before';
    expect((await session.photo(path('a')))?.size).toBe(picture('a').bytes.byteLength);
    await expect(session.photo(path('z'))).rejects.toMatchObject({ kind: 'offline' });
  });
});

it('trusts no path from a file', () => {
  expect(splitPath('pest_photos/a.jpg')).toEqual({ folder: 'pest_photos', name: 'a.jpg' });
  for (const odd of ['a.jpg', '/etc/a.jpg', 'pest_photos/', 'pest_photos/..', 'pest_photos/x/a.jpg', 'pest_photos/..\\a.jpg', 'other/a.jpg']) {
    expect(splitPath(odd)).toBeNull();
  }
});
