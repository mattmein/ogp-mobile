/** The few calls to Google Drive (REST v3) this app needs. */

export interface DriveFile {
  id: string;
  name: string;
  headRevisionId: string | null;
  md5Checksum: string | null;
  sha256Checksum?: string | null;
  modifiedTime: string;
  canEdit: boolean;
  trashed: boolean;
  /** Display name; Google fills it in for signed-in users only. */
  lastModifiedBy: string | null;
  shared: boolean;
}

export interface DriveRevision {
  id: string;
  md5Checksum: string | null;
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
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FILE_FIELDS =
  'id,name,headRevisionId,md5Checksum,sha256Checksum,modifiedTime,trashed,shared,driveId,' +
  'capabilities(canEdit,canModifyContent),lastModifyingUser(displayName)';
const JSON_TYPE = 'application/json';
/** Without a limit a dead connection keeps the request, and with it the sync, forever. */
const READ_TIMEOUT_MS = 45_000;
const WRITE_TIMEOUT_MS = 120_000;
const RETRY_AFTER_MS = [500, 1500];

type Raw = Record<string, unknown>;
type Params = Record<string, string>;

const raw = (value: unknown): Raw => (typeof value === 'object' && value !== null ? (value as Raw) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(raw) : []);

function toFile(value: unknown): DriveFile {
  const file = raw(value);
  const can = raw(file.capabilities);
  return {
    id: text(file.id) ?? '',
    name: text(file.name) ?? '',
    headRevisionId: text(file.headRevisionId),
    md5Checksum: text(file.md5Checksum),
    sha256Checksum: text(file.sha256Checksum),
    modifiedTime: text(file.modifiedTime) ?? '',
    // A locked file can be edited by role, but its content cannot be modified.
    canEdit: can.canEdit === true && can.canModifyContent !== false,
    trashed: file.trashed === true,
    lastModifiedBy: text(raw(file.lastModifyingUser).displayName),
    // Google leaves `shared` out for files in a shared drive.
    shared: file.shared === true || text(file.driveId) !== null,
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

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class DriveClient {
  constructor(
    private readonly getToken: () => string | null,
    // Called through an arrow: a bare `fetch` refuses to run with another `this`.
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
    private readonly sleep: (ms: number) => Promise<void> = pause,
  ) {}

  /** The `.ogp` files this app may see: picked before, or created by it. Newest first. */
  async listPlans(): Promise<DriveFile[]> {
    const files = await this.pages(API, 'files', FILE_FIELDS, {
      q: 'trashed = false',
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
    const revisions = await this.pages(`${fileUrl(id)}/revisions`, 'revisions', 'id,md5Checksum');
    return revisions.map((r) => ({ id: text(r.id) ?? '', md5Checksum: text(r.md5Checksum) }));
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
    const init = { method: 'PATCH', headers: { 'Content-Type': JSON_TYPE }, body: content };
    return toFile(parse(await this.send(url, init)));
  }

  /** A new file in the user's own "My Drive". Never repeated on failure, see `update`. */
  async create(name: string, content: string): Promise<DriveFile> {
    const url = withParams(UPLOAD, {
      uploadType: 'multipart',
      supportsAllDrives: 'true',
      fields: FILE_FIELDS,
    });
    const boundary = `ogp-${crypto.randomUUID()}`;
    const part = (body: string) =>
      `--${boundary}\r\nContent-Type: ${JSON_TYPE}; charset=UTF-8\r\n\r\n${body}\r\n`;
    const init = {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: `${part(JSON.stringify({ name, mimeType: JSON_TYPE }))}${part(content)}--${boundary}--`,
    };
    return toFile(parse(await this.send(url, init)));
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
