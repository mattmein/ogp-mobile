/** The few calls to Google Drive (REST v3) this app needs. */

export interface DriveFile {
  id: string;
  name: string;
  headRevisionId: string | null;
  md5Checksum: string | null;
  modifiedTime: string;
  canEdit: boolean;
  trashed: boolean;
  /** Display name; Google fills it in for signed-in users only. */
  lastModifiedBy: string | null;
  /** The folders it is in, as far as Google tells this app. */
  parents: string[];
}

/** A picture or a folder. */
export interface DriveItem {
  id: string;
  isFolder: boolean;
  parents: string[];
}

export interface DriveRevision {
  id: string;
  md5Checksum: string | null;
  /** In bytes. */
  size: number | null;
}

export type DriveErrorKind =
  /** No token, expired, or without the right to the user's files: sign in again. */
  | 'auth'
  /** May be read, but not written to. */
  | 'forbidden'
  /** Gone, or this app was never given the file. */
  | 'notFound'
  /** No answer. For an upload that means: nobody knows whether it arrived. */
  | 'offline'
  | 'rate'
  | 'server'
  /** The content is no UTF-8 text. */
  | 'corrupt'
  | 'request';

export class DriveError extends Error {
  constructor(
    readonly kind: DriveErrorKind,
    /** Google's own short reason, for example `storageQuotaExceeded`. */
    readonly reason = '',
  ) {
    super(reason ? `${kind}: ${reason}` : kind);
    this.name = 'DriveError';
  }
}

const API = 'https://www.googleapis.com/drive/v3/files';
const ABOUT = 'https://www.googleapis.com/drive/v3/about';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FILE_FIELDS =
  'id,name,parents,headRevisionId,md5Checksum,modifiedTime,trashed,' +
  'capabilities(canEdit,canModifyContent),lastModifyingUser(displayName)';
/** Without a limit a dead connection keeps the request, and with it the sync, forever. */
const READ_TIMEOUT_MS = 45_000;
const WRITE_TIMEOUT_MS = 120_000;
const RETRY_AFTER_MS = [500, 1500];
const FOLDER = 'application/vnd.google-apps.folder';
const JPEG = 'image/jpeg';

type Raw = Record<string, unknown>;
type Params = Record<string, string>;

const raw = (value: unknown): Raw => (typeof value === 'object' && value !== null ? (value as Raw) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const texts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : []).filter((item) => typeof item === 'string');
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(raw) : []);

function toFile(value: unknown): DriveFile {
  const file = raw(value);
  const can = raw(file.capabilities);
  return {
    id: text(file.id) ?? '',
    name: text(file.name) ?? '',
    headRevisionId: text(file.headRevisionId),
    md5Checksum: text(file.md5Checksum),
    modifiedTime: text(file.modifiedTime) ?? '',
    // A locked file can be edited by role, but its content cannot be modified.
    canEdit: can.canEdit === true && can.canModifyContent !== false,
    trashed: file.trashed === true,
    lastModifiedBy: text(raw(file.lastModifyingUser).displayName),
    parents: texts(file.parents),
  };
}

function httpError(status: number, body: string): DriveError {
  let reason = '';
  try {
    const { error } = raw(JSON.parse(body));
    reason = text(list(raw(error).errors)[0]?.reason) ?? text(raw(error).status) ?? '';
  } catch {
    // A proxy answered with a web page: the status has to do.
  }
  if (status === 401) return new DriveError('auth', reason);
  if (status === 403) {
    if (/rateLimit/i.test(reason)) return new DriveError('rate', reason);
    if (/insufficientPermissions|SCOPE/.test(reason)) return new DriveError('auth', reason);
    if (reason === 'appNotAuthorizedToFile') return new DriveError('notFound', reason);
    return new DriveError('forbidden', reason);
  }
  if (status === 404) return new DriveError('notFound', reason);
  if (status === 429) return new DriveError('rate', reason);
  return new DriveError(status >= 500 ? 'server' : 'request', reason || String(status));
}

function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new DriveError('corrupt');
  }
}

const encode = (value: string) => new TextEncoder().encode(value);
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class DriveClient {
  constructor(
    private readonly getToken: () => string | null,
    // Called through an arrow: a bare `fetch` refuses to run with another `this`.
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
    private readonly sleep: (ms: number) => Promise<void> = pause,
  ) {}

  /** Whose Drive this is. Null when Google keeps it to itself. */
  async accountEmail(): Promise<string | null> {
    const about = await this.getJson(ABOUT, { fields: 'user(emailAddress)' });
    return text(raw(about.user).emailAddress);
  }

  /** The `.ogp` files this app may see: those picked in it before. Newest first. */
  async listPlans(): Promise<DriveFile[]> {
    const files = await this.pages(API, 'files', FILE_FIELDS, {
      q: `trashed = false and mimeType != '${JPEG}'`, // not every photo
      orderBy: 'modifiedTime desc',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    // Drive's own name filter only matches the start of a name.
    return files.map(toFile).filter((file) => /\.ogp$/i.test(file.name));
  }

  async getMeta(id: string): Promise<DriveFile> {
    return toFile(await this.getJson(fileUrl(id), { fields: FILE_FIELDS, supportsAllDrives: 'true' }));
  }

  async download(id: string): Promise<string> {
    return decode(await this.get(fileUrl(id), { alt: 'media', supportsAllDrives: 'true' }));
  }

  /** Oldest first, as Google sends them. The oldest ones may be missing. */
  async listRevisions(id: string): Promise<DriveRevision[]> {
    const revisions = await this.pages(`${fileUrl(id)}/revisions`, 'revisions', 'id,md5Checksum,size');
    return revisions.map((r) => ({
      id: text(r.id) ?? '',
      md5Checksum: text(r.md5Checksum),
      size: Number(text(r.size)) || null, // Google writes long numbers as text
    }));
  }

  async downloadRevision(id: string, revisionId: string): Promise<string> {
    const url = `${fileUrl(id)}/revisions/${encodeURIComponent(revisionId)}`;
    return decode(await this.get(url, { alt: 'media' }));
  }

  /**
   * Replaces the content and nothing else: name, folder and sharing stay. Never repeated
   * on failure, because it may have arrived all the same.
   */
  async update(id: string, content: string): Promise<DriveFile> {
    const url = withParams(`${UPLOAD}/${encodeURIComponent(id)}`, {
      uploadType: 'media',
      supportsAllDrives: 'true',
      fields: FILE_FIELDS,
    });
    const init = { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: content };
    return toFile(parse(await this.send(url, init)));
  }

  // -- pictures and their folders. This app sees those it has made and those picked in it.

  async findByName(name: string): Promise<DriveItem[]> {
    const quoted = name.replace(/[\\']/g, '\\$&');
    const items = await this.pages(API, 'files', 'id,mimeType,parents', {
      q: `name = '${quoted}' and trashed = false`,
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    return items.map((item) => ({
      id: text(item.id) ?? '',
      isFolder: item.mimeType === FOLDER,
      parents: texts(item.parents),
    }));
  }

  async downloadBytes(id: string): Promise<ArrayBuffer> {
    return this.get(fileUrl(id), { alt: 'media', supportsAllDrives: 'true' });
  }

  createFolder(name: string, parent: string): Promise<string> {
    return this.create(API, {}, 'application/json', JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }));
  }

  /** Not repeated on failure: look for the name first, it may have arrived. */
  uploadPhoto(name: string, parent: string, bytes: ArrayBuffer): Promise<string> {
    const boundary = `ogp-${crypto.randomUUID()}`;
    const head =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify({ name, mimeType: JPEG, parents: [parent] })}\r\n` +
      `--${boundary}\r\nContent-Type: ${JPEG}\r\n\r\n`;
    const parts = [encode(head), new Uint8Array(bytes), encode(`\r\n--${boundary}--`)];
    const body = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      body.set(part, at);
      at += part.length;
    }
    return this.create(UPLOAD, { uploadType: 'multipart' }, `multipart/related; boundary=${boundary}`, body);
  }

  private async create(url: string, params: Params, type: string, body: BodyInit): Promise<string> {
    const target = withParams(url, { ...params, supportsAllDrives: 'true', fields: 'id' });
    const id = text(parse(await this.send(target, { method: 'POST', headers: { 'Content-Type': type }, body })).id);
    if (!id) throw new DriveError('server', 'unreadable answer');
    return id;
  }

  private async pages(url: string, key: string, fields: string, params: Params = {}): Promise<Raw[]> {
    const items: Raw[] = [];
    let pageToken: string | null = null;
    do {
      const page: Raw = await this.getJson(url, {
        ...params,
        pageSize: '1000',
        fields: `nextPageToken,${key}(${fields})`,
        ...(pageToken ? { pageToken } : {}),
      });
      items.push(...list(page[key]));
      pageToken = text(page.nextPageToken);
    } while (pageToken);
    return items;
  }

  private async getJson(url: string, params: Params): Promise<Raw> {
    return parse(await this.get(url, params));
  }

  /** Reading twice does no harm, so a busy server gets two more chances. */
  private async get(url: string, params: Params): Promise<ArrayBuffer> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.send(withParams(url, params), { cache: 'no-store' });
      } catch (error) {
        const wait = RETRY_AFTER_MS[attempt];
        const passing = error instanceof DriveError && /^(rate|server)$/.test(error.kind);
        if (!passing || wait === undefined) throw error;
        await this.sleep(wait);
      }
    }
  }

  private async send(
    url: string,
    init: RequestInit & { headers?: Record<string, string> },
  ): Promise<ArrayBuffer> {
    const token = this.getToken();
    if (!token) throw new DriveError('auth');
    let status: number;
    let body: ArrayBuffer;
    try {
      const response = await this.fetchFn(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(init.method ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS),
      });
      status = response.status;
      body = await response.arrayBuffer(); // the connection can still break here
    } catch {
      throw new DriveError('offline');
    }
    if (status < 200 || status > 299) throw httpError(status, new TextDecoder().decode(body));
    return body;
  }
}

const fileUrl = (id: string) => `${API}/${encodeURIComponent(id)}`;
const withParams = (url: string, params: Params) => `${url}?${new URLSearchParams(params)}`;

/** A 2xx answer nobody can read says nothing about what happened, like a 5xx. */
function parse(body: ArrayBuffer): Raw {
  try {
    return raw(JSON.parse(decode(body)));
  } catch {
    throw new DriveError('server', 'unreadable answer');
  }
}
