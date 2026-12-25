/** Google Drive in memory, behind a `fetch`: files, revisions, rights, delays and failures. */
import { createHash } from 'node:crypto';
import { DriveClient } from '../../src/cloud/drive';

export interface FakeRevision {
  id: string;
  bytes: Buffer;
  modifiedTime: string;
  user: string;
}
export interface FakeFile {
  id: string;
  name: string;
  parents: string[];
  trashed: boolean;
  /** User → may write. */
  rights: Record<string, 'reader' | 'writer'>;
  /** Picked in or created by the app (scope `drive.file`). */
  openToApp: boolean;
  revisions: FakeRevision[];
}
export interface FakeRequest {
  user: string;
  method: string;
  url: URL;
  kind: 'list' | 'meta' | 'download' | 'revisions' | 'revision' | 'update' | 'create';
  headers: Headers;
  body: string;
}
type Failure =
  | { status: number; reason?: string }
  /** The connection breaks before or after the server has done its work. */
  | 'before'
  | 'after';

const hash = (kind: string, bytes: Buffer) => createHash(kind).update(bytes).digest('hex');
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const refuse = (status: number, reason: string) =>
  json({ error: { code: status, message: reason, errors: [{ reason }] } }, status);

export class FakeDrive {
  readonly files = new Map<string, FakeFile>();
  readonly log: FakeRequest[] = [];
  readonly expired = new Set<string>();
  /** Every wait of the clients, in milliseconds. */
  readonly sleeps: number[] = [];
  pageSize = 100;
  /** Runs before the server looks at a request, and before its answer arrives. */
  onRequest: (request: FakeRequest) => unknown = () => {};
  onAnswer: (request: FakeRequest) => unknown = () => {};
  /** Asked once per request. */
  fail: (request: FakeRequest) => Failure | undefined = () => undefined;
  private ids = 0;

  addFile(name: string, text: string | Buffer, rights: FakeFile['rights']): FakeFile {
    const file: FakeFile = {
      id: `file-${++this.ids}`,
      name,
      parents: ['folder'],
      trashed: false,
      rights,
      openToApp: true,
      revisions: [],
    };
    this.files.set(file.id, file);
    this.write(file.id, text, Object.keys(rights)[0] ?? '');
    return file;
  }

  /** What the desktop's sync folder does: the file is replaced, no questions asked. */
  write(id: string, text: string | Buffer, user: string): FakeRevision {
    const revision = {
      id: `rev-${++this.ids}`,
      bytes: Buffer.from(text as string),
      modifiedTime: new Date(Date.UTC(2027, 0, 1) + this.ids * 1000).toISOString(),
      user,
    };
    this.file(id).revisions.push(revision);
    return revision;
  }

  text(id: string): string {
    return this.head(this.file(id)).bytes.toString('utf8');
  }

  client(user: string): DriveClient {
    return new DriveClient(
      () => `token-${user}`,
      this.fetch,
      async (ms) => void this.sleeps.push(ms),
    );
  }

  kinds(): string[] {
    return this.log.map((request) => request.kind);
  }

  fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    const method = init.method ?? 'GET';
    const request: FakeRequest = {
      user: (headers.get('Authorization') ?? '').replace('Bearer token-', ''),
      method,
      url,
      kind: this.kindOf(method, url),
      headers,
      body: String(init.body ?? ''),
    };
    this.log.push(request);
    const failure = this.fail(request);
    await this.onRequest(request);
    if (failure === 'before') throw new TypeError('Failed to fetch');
    const answer =
      typeof failure === 'object'
        ? refuse(failure.status, failure.reason ?? 'backendError')
        : this.serve(request);
    await this.onAnswer(request);
    if (failure === 'after') throw new TypeError('Failed to fetch');
    return answer;
  };

  private kindOf(method: string, { pathname, searchParams }: URL): FakeRequest['kind'] {
    if (method === 'PATCH') return 'update';
    if (method === 'POST') return 'create';
    if (pathname.endsWith('/files')) return 'list';
    if (pathname.endsWith('/revisions')) return 'revisions';
    if (pathname.includes('/revisions/')) return 'revision';
    return searchParams.get('alt') === 'media' ? 'download' : 'meta';
  }

  private serve({ user, kind, url, body, headers }: FakeRequest): Response {
    if (!user || this.expired.has(user)) return refuse(401, 'authError');
    if (kind === 'list') {
      const visible = [...this.files.values()].filter(
        (file) => file.openToApp && file.rights[user] && !file.trashed,
      );
      return this.page(url, 'files', visible.map((file) => this.meta(file, user)));
    }
    if (kind === 'create') {
      const parts = body.split(/--ogp-[\w-]+(?:--)?\r?\n?/).filter(Boolean);
      const [meta = '', media = ''] = parts.map((part) =>
        part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''),
      );
      const { name } = JSON.parse(meta) as { name: string };
      return json(this.meta(this.addFile(name, media, { [user]: 'writer' }), user));
    }

    const [, , , , id = '', , revisionId = ''] = url.pathname
      .replace('/upload/', '/')
      .split('/')
      .map(decodeURIComponent);
    const file = this.files.get(id);
    if (!file?.openToApp || !file.rights[user]) return refuse(404, 'notFound');
    switch (kind) {
      case 'meta':
        return json(this.meta(file, user));
      case 'download':
        return new Response(new Uint8Array(this.head(file).bytes));
      case 'revisions':
        return this.page(
          url,
          'revisions',
          file.revisions.map((r) => ({ id: r.id, md5Checksum: hash('md5', r.bytes) })),
        );
      case 'revision': {
        const revision = file.revisions.find((r) => r.id === revisionId);
        return revision ? new Response(new Uint8Array(revision.bytes)) : refuse(404, 'notFound');
      }
      default: {
        if (file.rights[user] !== 'writer') return refuse(403, 'insufficientFilePermissions');
        if (headers.get('Content-Type') !== 'application/json') return refuse(400, 'badContent');
        this.write(id, body, user);
        return json(this.meta(file, user));
      }
    }
  }

  private file(id: string): FakeFile {
    const file = this.files.get(id);
    if (!file) throw new Error(`no file ${id}`);
    return file;
  }

  private head(file: FakeFile): FakeRevision {
    const head = file.revisions.at(-1);
    if (!head) throw new Error('a file has at least one revision');
    return head;
  }

  private meta(file: FakeFile, user: string) {
    const head = this.head(file);
    const canEdit = file.rights[user] === 'writer';
    return {
      id: file.id,
      name: file.name,
      headRevisionId: head.id,
      md5Checksum: hash('md5', head.bytes),
      sha256Checksum: hash('sha256', head.bytes),
      modifiedTime: head.modifiedTime,
      trashed: file.trashed,
      shared: Object.keys(file.rights).length > 1,
      capabilities: { canEdit, canModifyContent: canEdit },
      lastModifyingUser: { displayName: head.user },
    };
  }

  private page(url: URL, key: string, items: unknown[]): Response {
    const from = Number(url.searchParams.get('pageToken') ?? 0);
    const to = from + this.pageSize;
    const more = to < items.length ? { nextPageToken: String(to) } : {};
    return json({ [key]: items.slice(from, to), ...more });
  }
}
