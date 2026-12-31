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
  /** Picked in the app before (scope `drive.file`). */
  openToApp: boolean;
  /** Made by this app for this user: nobody else's app sees it. */
  madeFor?: string;
  mimeType: string;
  revisions: FakeRevision[];
}
export interface FakeRequest {
  user: string;
  method: string;
  url: URL;
  kind: 'about' | 'list' | 'meta' | 'download' | 'revisions' | 'revision' | 'update' | 'folder' | 'photo';
  headers: Headers;
  body: string;
  bytes: Buffer;
}
type Failure =
  | { status: number; reason?: string }
  /** The connection breaks before or after the server has done its work. */
  | 'before'
  | 'after';

const md5 = (bytes: Buffer) => createHash('md5').update(bytes).digest('hex');
const FOLDER = 'application/vnd.google-apps.folder';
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
  /** Nobody could check whether Google names the folder of a file to an app like this one. */
  tellsParents = true;
  /** So many requests for the revisions are answered without the newest one. */
  revisionLag = 0;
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
      mimeType: 'application/octet-stream',
      revisions: [],
    };
    this.files.set(file.id, file);
    this.write(file.id, text, Object.keys(rights)[0] ?? '');
    return file;
  }

  addFolder(name: string, id: string, parents: string[], rights: FakeFile['rights']): FakeFile {
    const folder: FakeFile = { id, name, parents, trashed: false, rights, openToApp: false, mimeType: FOLDER, revisions: [] };
    this.files.set(id, folder);
    return folder;
  }

  /** Paths of everything below a folder, as the desktop sees them. */
  tree(folderId: string): string[] {
    return [...this.files.values()]
      .filter((file) => file.parents.includes(folderId) && !file.trashed)
      .flatMap((file) =>
        file.mimeType === FOLDER ? this.tree(file.id).map((path) => `${file.name}/${path}`) : [file.name],
      )
      .sort();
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
      body: typeof init.body === 'string' ? init.body : '',
      bytes: Buffer.from((init.body as string | Uint8Array | undefined) ?? ''),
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
    if (method === 'POST') return pathname.startsWith('/upload/') ? 'photo' : 'folder';
    if (pathname.endsWith('/about')) return 'about';
    if (pathname.endsWith('/files')) return 'list';
    if (pathname.endsWith('/revisions')) return 'revisions';
    if (pathname.includes('/revisions/')) return 'revision';
    return searchParams.get('alt') === 'media' ? 'download' : 'meta';
  }

  private isOpen(file: FakeFile, user: string): boolean {
    return file.openToApp && Boolean(file.rights[user]) && (file.madeFor ?? user) === user;
  }

  /** A folder, or a picture as one part after its description. */
  private create({ user, kind, headers, body, bytes }: FakeRequest): Response {
    let about = body;
    let content: Buffer | null = null;
    if (kind === 'photo') {
      const [, boundary = '?'] = /^multipart\/related; boundary=(.+)$/.exec(headers.get('Content-Type') ?? '') ?? [];
      const [start, first, second, end] = bytes.toString('latin1').split(`--${boundary}`);
      if (start !== '' || end !== '--' || !first || !second) return refuse(400, 'badContent');
      const contentOf = (part: string) => Buffer.from(part.slice(part.indexOf('\r\n\r\n') + 4, -2), 'latin1');
      about = contentOf(first).toString('utf8');
      content = contentOf(second);
    }
    const { name, mimeType, parents } = JSON.parse(about) as Pick<FakeFile, 'name' | 'mimeType' | 'parents'>;
    const parent = this.files.get(parents[0] ?? '');
    if (!parent || parent.trashed || !this.isOpen(parent, user)) return refuse(404, 'notFound');
    if (parent.rights[user] !== 'writer') return refuse(403, 'insufficientParentPermissions');
    const id = `made-${++this.ids}`;
    const rights = { ...parent.rights };
    this.files.set(id, { id, name, mimeType, parents, rights, trashed: false, openToApp: true, madeFor: user, revisions: [] });
    if (content) this.write(id, content, user);
    return json({ id });
  }

  private serve(request: FakeRequest): Response {
    const { user, kind, url, body, headers } = request;
    if (!user || this.expired.has(user)) return refuse(401, 'authError');
    if (kind === 'about') return json({ user: { emailAddress: `${user}@garten.example` } });
    if (kind === 'list') {
      const q = url.searchParams.get('q') ?? '';
      const name = /^name = '((?:[^'\\]|\\.)*)' and trashed = false$/.exec(q)?.[1]?.replace(/\\(.)/g, '$1');
      const isPlans = q === "trashed = false and mimeType != 'image/jpeg'";
      if (name === undefined && !isPlans) return refuse(400, 'invalid');
      const visible = [...this.files.values()]
        .filter((file) => this.isOpen(file, user) && !file.trashed)
        .filter((file) => (isPlans ? file.mimeType !== 'image/jpeg' : file.name === name));
      return this.page(url, 'files', visible.map((file) => this.meta(file, user)));
    }
    if (kind === 'folder' || kind === 'photo') return this.create(request);
    const [, , , , id = '', , revisionId = ''] = url.pathname
      .replace('/upload/', '/')
      .split('/')
      .map(decodeURIComponent);
    const file = this.files.get(id);
    // Reports say that a picked folder can be written into, but not looked up.
    if (!file || file.mimeType === FOLDER || !this.isOpen(file, user)) return refuse(404, 'notFound');
    switch (kind) {
      case 'meta':
        return json(this.meta(file, user));
      case 'download':
        return new Response(new Uint8Array(this.head(file).bytes));
      case 'revisions': {
        const shown = this.revisionLag-- > 0 ? file.revisions.slice(0, -1) : file.revisions;
        const items = shown.map((r) => ({
          id: r.id,
          md5Checksum: md5(r.bytes),
          size: String(r.bytes.length),
        }));
        return this.page(url, 'revisions', items);
      }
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
    const { id, name, mimeType, parents, trashed } = file;
    if (mimeType === FOLDER) return { id, name, mimeType, parents, trashed };
    const head = this.head(file);
    const canEdit = file.rights[user] === 'writer';
    return {
      id,
      name,
      mimeType,
      parents: this.tellsParents ? parents : undefined,
      headRevisionId: head.id,
      md5Checksum: md5(head.bytes),
      modifiedTime: head.modifiedTime,
      trashed,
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
