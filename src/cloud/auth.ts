/**
 * Sign-in with Google without a server: the page is left for Google's own and comes back
 * with an access token in the address (OAuth implicit flow). There is no refresh token. After
 * about an hour the page goes there once more, and Google sends it back without a question
 * as long as the browser is signed in there (ADR-009).
 */

/** The app sees only the files its users have picked in it. */
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
/** Answers with nothing, and says that Google can be reached. */
const PROBE_URL = 'https://accounts.google.com/generate_204';
/** In `sessionStorage`: an answer counts only in the tab that has asked. */
const PENDING_KEY = 'ogp-mobile.sign-in';
/** In `localStorage`: they outlive the closed app. */
const TOKEN_KEY = 'ogp-mobile.token';
const ACCOUNT_KEY = 'ogp-mobile.account';
/** A token this close to its end is not worth starting a sync with. */
const MARGIN_MS = 60_000;
/** One that is shorter than this must not be renewed on its own: the app would only reload. */
const WORTH_RENEWING_MS = 600_000;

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
  /** Handed back as well: what was on the screen. Has to survive `JSON`. */
  view?: unknown;
  /** Google answers at once, without showing anything: with a token or with a no. */
  isSilent?: boolean;
}

interface Pending {
  state: string;
  returnTo: string | null;
  view: unknown;
  isSilent: boolean;
}

/** Google compares it letter by letter with the addresses registered for the client. */
const redirectUri = ({ origin, pathname }: Pick<Location, 'origin' | 'pathname'>) =>
  origin + pathname;

/** Leaves the page. */
export function startSignIn(
  { returnTo, view, isSilent = false }: SignInOptions = {},
  page: Pick<Location, 'origin' | 'pathname' | 'assign' | 'replace'> = location,
): void {
  const config = cloudConfig();
  if (!config) throw new AuthError('not-configured');
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  try {
    const pending: Pending = { state, returnTo: returnTo ?? null, view: view ?? null, isSilent };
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
  const account = storedAccount();
  if (account?.email) params.set('login_hint', account.email);
  if (isSilent) params.set('prompt', 'none');
  // After signing out somebody may want to go on with another account.
  else if (!account) params.set('prompt', 'select_account');
  // Only a token brings this back. So the page can never be sent there in circles.
  if (account) keepAccount({ ...account, mayRenew: false });
  // Nobody has chosen to leave, so the way back should not lead there either.
  page[isSilent ? 'replace' : 'assign'](`${AUTH_URL}?${params}`);
}

/** There is no valid token, but Google is likely to give one without a question. */
export const canRenew = (): boolean =>
  cloudConfigured() && currentToken() === null && !!storedAccount()?.mayRenew;

/** Without this the way there could end on an error page of the browser, far from the plan. */
export async function isGoogleThere(patienceMs: number): Promise<boolean> {
  try {
    await fetch(PROBE_URL, {
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(patienceMs),
    });
    return true;
  } catch {
    return false;
  }
}

// -- the way back ----------------------------------------------------------------

export type SignInAnswer =
  /** The page was opened in the usual way. */
  | { status: 'none' }
  | { status: 'ok'; returnTo: string | null; view: unknown; isSilent: boolean }
  /** `isSilent`: nobody has asked for it, so nobody needs to hear about it. */
  | { status: 'error'; error: AuthError; returnTo: string | null; view: unknown; isSilent: boolean };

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
  const asked = {
    returnTo: pending?.returnTo ?? null,
    view: pending?.view ?? null,
    isSilent: pending?.isSilent ?? false,
  };
  const failed = (kind: AuthErrorKind, reason = ''): SignInAnswer => ({
    status: 'error',
    error: new AuthError(kind, reason),
    ...asked,
  });
  if (!pending || answer.get('state') !== pending.state) return failed('state');

  const refusal = answer.get('error');
  if (refusal) return failed(refusal === 'access_denied' ? 'denied' : 'other', refusal);
  const scopes = (answer.get('scope') ?? SCOPE).split(' ');
  if (!scopes.includes(SCOPE)) return failed('denied', 'scope');
  const value = answer.get('access_token');
  const seconds = Number(answer.get('expires_in'));
  if (!value || !(seconds > 0)) return failed('other', 'incomplete answer');

  const lifetime = seconds * 1000;
  keepToken({ value, expiresAt: Date.now() + lifetime });
  keepAccount({ email: null, ...storedAccount(), mayRenew: lifetime > WORTH_RENEWING_MS });
  return { status: 'ok', ...asked };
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

function keep(key: string, value: Token | Account | null): void {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Then it lasts until the next reload.
  }
}

function stored(key: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return typeof value === 'object' ? (value as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
}

/** Until its end, about an hour, also when the app is closed in between. */
function keepToken(next: Token | null): void {
  token = next;
  keep(TOKEN_KEY, next);
}

function storedToken(): Token | null {
  const { value, expiresAt } = stored(TOKEN_KEY) ?? {};
  return typeof value === 'string' && typeof expiresAt === 'number' ? { value, expiresAt } : null;
}

const isValid = (candidate: Token | null): candidate is Token =>
  candidate !== null && Date.now() < candidate.expiresAt - MARGIN_MS;

export function currentToken(): string | null {
  // Another tab may have a newer one.
  if (!isValid(token)) token = storedToken();
  if (isValid(token)) return token.value;
  if (token) keepToken(null);
  return null;
}

/** Google does not take it any more. The next sign-in brings a new one. */
export function forgetToken(): void {
  keepToken(null);
}

// -- the account -----------------------------------------------------------------

/** Who has signed in on this device, until they sign out. */
interface Account {
  /** Only ever sent to Google, so that it need not ask which account is meant. */
  email: string | null;
  mayRenew: boolean;
}

const keepAccount = (next: Account | null) => keep(ACCOUNT_KEY, next);

function storedAccount(): Account | null {
  const account = stored(ACCOUNT_KEY);
  if (!account) return null;
  return {
    email: typeof account.email === 'string' ? account.email : null,
    mayRenew: account.mayRenew === true,
  };
}

export const isSignedIn = (): boolean => currentToken() !== null || storedAccount() !== null;

export function rememberEmail(email: string | null): void {
  const account = storedAccount();
  if (account) keepAccount({ ...account, email });
}

/**
 * On this device only. Revoking the token at Google would withdraw the user's consent, and
 * with it the access of all their devices.
 */
export function signOut(): void {
  keepToken(null);
  keepAccount(null);
}
