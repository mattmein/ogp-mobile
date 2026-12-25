/**
 * Sign-in with Google without a server: the page is left for Google's own and comes back
 * with an access token in the address (OAuth implicit flow). There is no refresh token;
 * after about an hour the user is sent there again.
 */

/** The app sees only files the user picked in it or it created itself. */
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const PENDING_KEY = 'ogp-mobile.sign-in';
const TOKEN_KEY = 'ogp-mobile.token';
/** A token this close to its end is not worth starting a sync with. */
const MARGIN_MS = 60_000;

export interface CloudConfig {
  clientId: string;
  apiKey: string;
  /** The number of the Google Cloud project. */
  appId: string;
}

/** Null when this build was made without Google access. */
export function cloudConfig(): CloudConfig | null {
  const { VITE_GOOGLE_CLIENT_ID, VITE_GOOGLE_API_KEY, VITE_GOOGLE_APP_ID } = import.meta.env;
  const config = {
    clientId: String(VITE_GOOGLE_CLIENT_ID ?? ''),
    apiKey: String(VITE_GOOGLE_API_KEY ?? ''),
    appId: String(VITE_GOOGLE_APP_ID ?? ''),
  };
  return config.clientId && config.apiKey && config.appId ? config : null;
}

export const cloudConfigured = (): boolean => cloudConfig() !== null;

export type AuthErrorKind =
  /** The user said no, or left out the access to the files. */
  | 'denied'
  /** The answer does not belong to a sign-in started here. */
  | 'state'
  | 'not-configured'
  /** The browser refuses `sessionStorage`; the answer could not be checked. */
  | 'storage'
  | 'other';

export class AuthError extends Error {
  constructor(
    readonly kind: AuthErrorKind,
    /** Google's own short reason. Never the token. */
    readonly reason = '',
  ) {
    super(reason ? `${kind}: ${reason}` : kind);
    this.name = 'AuthError';
  }
}

// -- the way there ---------------------------------------------------------------

export interface SignInOptions {
  /** Handed back by `finishSignIn`: where the user wants to go on. */
  returnTo?: string;
  /** Mail address of the account to suggest. */
  loginHint?: string;
  prompt?: 'none' | 'consent' | 'select_account';
}

interface Pending {
  state: string;
  returnTo: string | null;
}

/** Google compares it letter by letter with the addresses registered for the client. */
const redirectUri = ({ origin, pathname }: Pick<Location, 'origin' | 'pathname'>) =>
  origin + pathname;

/** Leaves the page. */
export function startSignIn(
  { returnTo, loginHint, prompt }: SignInOptions = {},
  page: Pick<Location, 'origin' | 'pathname' | 'assign'> = location,
): void {
  const config = cloudConfig();
  if (!config) throw new AuthError('not-configured');
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  try {
    const pending: Pending = { state, returnTo: returnTo ?? null };
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    throw new AuthError('storage');
  }
  const params = new URLSearchParams({
    response_type: 'token',
    client_id: config.clientId,
    redirect_uri: redirectUri(page),
    scope: SCOPE,
    state,
  });
  if (loginHint) params.set('login_hint', loginHint);
  if (prompt) params.set('prompt', prompt);
  page.assign(`${AUTH_URL}?${params}`);
}

// -- the way back ----------------------------------------------------------------

export type SignInAnswer =
  /** The page was opened in the usual way. */
  | { status: 'none' }
  | { status: 'ok'; returnTo: string | null }
  | { status: 'error'; error: AuthError; returnTo: string | null };

/** Call once at the start, before anything else looks at the address. */
export function finishSignIn(
  page: Pick<Location, 'hash' | 'pathname' | 'search'> = location,
  browser: Pick<History, 'state' | 'replaceState'> = history,
): SignInAnswer {
  const answer = new URLSearchParams(page.hash.replace(/^#/, ''));
  if (!answer.has('access_token') && !(answer.has('error') && answer.has('state'))) {
    return { status: 'none' };
  }
  // First of all, so the token is neither bookmarked nor shared with the address.
  browser.replaceState(browser.state, '', page.pathname + page.search);

  const pending = takePending();
  const returnTo = pending?.returnTo ?? null;
  const failed = (kind: AuthErrorKind, reason = ''): SignInAnswer => ({
    status: 'error',
    error: new AuthError(kind, reason),
    returnTo,
  });
  if (!pending || answer.get('state') !== pending.state) return failed('state');

  const refusal = answer.get('error');
  if (refusal) return failed(refusal === 'access_denied' ? 'denied' : 'other', refusal);
  const scopes = (answer.get('scope') ?? SCOPE).split(' ');
  if (!scopes.includes(SCOPE)) return failed('denied', 'scope');
  const value = answer.get('access_token');
  const seconds = Number(answer.get('expires_in'));
  if (!value || !(seconds > 0)) return failed('other', 'incomplete answer');

  keepToken({ value, expiresAt: Date.now() + seconds * 1000 });
  return { status: 'ok', returnTo };
}

/** Good for one answer only. */
function takePending(): Pending | null {
  try {
    const stored = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return stored ? (JSON.parse(stored) as Pending) : null;
  } catch {
    return null;
  }
}

// -- the token -------------------------------------------------------------------

interface Token {
  value: string;
  expiresAt: number;
}

let token: Token | null = null;

/** Only for this tab and until it is closed: `sessionStorage` survives a reload, no more. */
function keepToken(next: Token | null): void {
  token = next;
  try {
    if (next) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Then it lasts until the next reload.
  }
}

function storedToken(): Token | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null') as Token | null;
    return typeof stored?.value === 'string' && typeof stored.expiresAt === 'number' ? stored : null;
  } catch {
    return null;
  }
}

export function currentToken(): string | null {
  token ??= storedToken();
  if (token && Date.now() < token.expiresAt - MARGIN_MS) return token.value;
  if (token) keepToken(null);
  return null;
}

/** Signs out here, and asks Google to withdraw the token. */
export async function forgetToken(fetchFn: typeof fetch = (i, init) => fetch(i, init)): Promise<void> {
  const value = (token ?? storedToken())?.value;
  keepToken(null);
  if (!value) return;
  try {
    // Google answers this address without CORS headers; the request counts all the same.
    await fetchFn(REVOKE_URL, {
      method: 'POST',
      mode: 'no-cors',
      body: new URLSearchParams({ token: value }),
    });
  } catch {
    // Offline: the token ends by itself within the hour.
  }
}
