import { describe, expect, it } from 'vitest';
import { DriveClient, DriveError } from '../src/cloud/drive';
import { FakeDrive, type FakeRequest } from './support/fakeDrive';

const setUp = () => {
  const drive = new FakeDrive();
  const file = drive.addFile('Garten.ogp', '{"name":"Möhre"}', { anna: 'writer', ben: 'reader' });
  return { drive, file, anna: drive.client('anna'), ben: drive.client('ben') };
};
const failure = async (promise: Promise<unknown>): Promise<DriveError> => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (error instanceof DriveError) return error;
  throw new Error(`expected a DriveError, got ${String(error)}`);
};

describe('reading', () => {
  it('knows whose Drive it is', async () => {
    const { drive, ben } = setUp();
    expect(await ben.accountEmail()).toBe('ben@garten.example');
    expect(drive.log[0]?.url.searchParams.get('fields')).toBe('user(emailAddress)');
  });

  it('describes a file for the user who asks', async () => {
    const { file, anna, ben } = setUp();
    expect(await anna.getMeta(file.id)).toMatchObject({
      id: file.id,
      name: 'Garten.ogp',
      headRevisionId: file.revisions[0]?.id,
      md5Checksum: expect.stringMatching(/^[0-9a-f]{32}$/),
      canEdit: true,
      trashed: false,
      lastModifiedBy: 'anna',
    });
    expect((await ben.getMeta(file.id)).canEdit).toBe(false);
  });

  it('asks for its fields by name and sends the token in the header only', async () => {
    const { drive, file, anna } = setUp();
    await anna.getMeta(file.id);
    const [request] = drive.log;
    expect(request?.url.searchParams.get('fields')).toContain('headRevisionId');
    expect(request?.url.searchParams.get('supportsAllDrives')).toBe('true');
    expect(request?.headers.get('Authorization')).toBe('Bearer token-anna');
    expect(request?.url.href).not.toContain('token-anna');
  });

  it('lists the plans of all pages, and nothing the app was not given', async () => {
    const { drive, anna } = setUp();
    drive.pageSize = 2;
    drive.addFile('Notizen.txt', '', { anna: 'writer' });
    drive.addFile('BALKON.OGP', '{}', { anna: 'writer' });
    drive.addFile('weg.ogp', '{}', { anna: 'writer' }).trashed = true;
    drive.addFile('fremd.ogp', '{}', { ben: 'writer' });
    drive.addFile('nie-gewaehlt.ogp', '{}', { anna: 'writer' }).openToApp = false;
    drive.addFile('Hof.ogp', '{}', { anna: 'writer' });
    const names = (await anna.listPlans()).map((file) => file.name);
    expect(names).toEqual(['Garten.ogp', 'BALKON.OGP', 'Hof.ogp']);
  });

  it('finds a photo by any name, and keeps photos out of the plans', async () => {
    const { drive, anna, ben } = setUp();
    const folder = drive.addFolder('Garten', 'garden', [], { anna: 'writer', ben: 'reader' });
    folder.openToApp = true;
    const name = "Anna's \\ Möhre.ogp";
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const id = await anna.uploadPhoto(name, 'garden', bytes.buffer);
    expect(await anna.findByName(name)).toEqual([{ id, isFolder: false, parents: ['garden'] }]);
    expect(new Uint8Array(await anna.downloadBytes(id))).toEqual(bytes);
    expect((await anna.listPlans()).map((file) => file.name)).toEqual(['Garten.ogp']);
    expect(await ben.findByName(name)).toEqual([]);
    expect((await failure(ben.createFolder('x', 'garden'))).kind).toBe('forbidden');
    expect((await failure(anna.createFolder('x', 'elsewhere'))).kind).toBe('notFound');
  });

  it('reads the content and every revision of it', async () => {
    const { drive, file, anna } = setUp();
    drive.pageSize = 1;
    const second = drive.write(file.id, '{"name":"Kürbis"}', 'ben');
    expect(await anna.download(file.id)).toBe('{"name":"Kürbis"}');
    const revisions = await anna.listRevisions(file.id);
    expect(revisions.map((r) => r.id)).toEqual(file.revisions.map((r) => r.id));
    expect(revisions.at(-1)?.id).toBe(second.id);
    expect(await anna.downloadRevision(file.id, revisions[0]?.id ?? '')).toBe('{"name":"Möhre"}');
  });

  it('refuses content that is no UTF-8 instead of guessing', async () => {
    const { drive, anna } = setUp();
    const broken = drive.addFile('x.ogp', Buffer.from([0x7b, 0xff, 0x7d]), { anna: 'writer' });
    expect((await failure(anna.download(broken.id))).kind).toBe('corrupt');
  });

  it('escapes ids', async () => {
    const urls: string[] = [];
    const client = new DriveClient(
      () => 't',
      async (input) => {
        urls.push(String(input));
        return new Response('{}');
      },
    );
    await client.getMeta('a/../b?c');
    await client.downloadRevision('a b', 'r/1');
    await client.update('x#y', '{}');
    expect(urls[0]).toContain('/files/a%2F..%2Fb%3Fc?');
    expect(urls[1]).toContain('/files/a%20b/revisions/r%2F1?');
    expect(urls[2]).toContain('/upload/drive/v3/files/x%23y?');
  });
});

describe('writing', () => {
  it('replaces the content and nothing else', async () => {
    const { drive, file, anna } = setUp();
    const before = { ...file };
    const meta = await anna.update(file.id, '{"name":"Süßkartoffel 🍠"}');
    expect(drive.text(file.id)).toBe('{"name":"Süßkartoffel 🍠"}');
    expect(meta.headRevisionId).toBe(file.revisions.at(-1)?.id);
    expect(file).toMatchObject({ name: before.name, parents: before.parents, rights: before.rights });
    const request = drive.log[0];
    expect(request?.method).toBe('PATCH');
    expect(request?.url.searchParams.get('uploadType')).toBe('media');
    expect(request?.headers.get('Content-Type')).toBe('application/json');
  });
});

describe('failures', () => {
  const failing = async (status: number, reason: string) => {
    const { drive, file, anna } = setUp();
    drive.fail = () => ({ status, reason });
    return failure(anna.getMeta(file.id));
  };

  it.each([
    [401, 'authError', 'auth'],
    [403, 'insufficientFilePermissions', 'forbidden'],
    [403, 'insufficientPermissions', 'auth'],
    [403, 'appNotAuthorizedToFile', 'notFound'],
    [403, 'userRateLimitExceeded', 'rate'],
    [404, 'notFound', 'notFound'],
    [429, 'rateLimitExceeded', 'rate'],
    [500, 'internalError', 'server'],
    [400, 'badRequest', 'request'],
  ])('%i %s is %s', async (status, reason, kind) => {
    expect(await failing(status, reason)).toMatchObject({ kind, reason });
  });

  it('reads a second and third time from a busy server, then gives up', async () => {
    const { drive, file, anna } = setUp();
    let left = 2;
    drive.fail = () => (left-- > 0 ? { status: 503 } : undefined);
    expect((await anna.getMeta(file.id)).name).toBe('Garten.ogp');
    expect(drive.log).toHaveLength(3);
    expect(drive.sleeps).toEqual([500, 1500]);
    left = 9;
    expect((await failure(anna.getMeta(file.id))).kind).toBe('server');
    expect(drive.log).toHaveLength(6);
  });

  it('never repeats an upload', async () => {
    const { drive, file, anna } = setUp();
    drive.fail = () => ({ status: 503 });
    expect((await failure(anna.update(file.id, '{}'))).kind).toBe('server');
    drive.fail = () => 'after';
    expect((await failure(anna.update(file.id, '{"b":1}'))).kind).toBe('offline');
    expect(drive.log).toHaveLength(2);
    expect(drive.text(file.id)).toBe('{"b":1}');
  });

  it('tells offline and a missing token from an answer', async () => {
    const { drive, file, anna } = setUp();
    drive.fail = () => 'before';
    expect((await failure(anna.getMeta(file.id))).kind).toBe('offline');
    expect(drive.log).toHaveLength(1);
    const signedOut = new DriveClient(() => null, drive.fetch);
    expect((await failure(signedOut.getMeta(file.id))).kind).toBe('auth');
    expect(drive.log).toHaveLength(1);
  });

  it('survives an answer that breaks off in the middle', async () => {
    const body = new ReadableStream({ pull: (c) => c.error(new TypeError('network error')) });
    const client = new DriveClient(() => 't', async () => new Response(body));
    expect((await failure(client.download('x'))).kind).toBe('offline');
  });

  it('keeps the token out of the message', async () => {
    const { drive, file } = setUp();
    drive.fail = (request: FakeRequest) => ({ status: 401, reason: `for ${request.kind}` });
    const error = await failure(drive.client('geheim').getMeta(file.id));
    expect(`${error.message} ${error.stack}`).not.toContain('geheim');
  });
});
