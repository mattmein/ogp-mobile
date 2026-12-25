import { beforeEach, describe, expect, it, vi } from 'vitest';

type Auth = typeof import('../src/cloud/auth');
let auth: Auth;
let session: Map<string, string>;

/** A page load: the module starts anew, `sessionStorage` stays. */
async function reload(): Promise<void> {
  vi.resetModules();
  auth = await import('../src/cloud/auth');
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2027-05-10T10:00:00Z') });
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client');
  vi.stubEnv('VITE_GOOGLE_API_KEY', 'key');
  vi.stubEnv('VITE_GOOGLE_APP_ID', '1');
  session = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => void session.set(key, value),
    removeItem: (key: string) => void session.delete(key),
  });
  await reload();
  return () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  };
});

function leave(returnTo?: string): URL {
  const assign = vi.fn();
  auth.startSignIn({ returnTo }, { origin: 'https://a.example', pathname: '/app/', assign });
  return new URL(assign.mock.calls[0]?.[0]);
}
function comeBack(fragment: string) {
  const replaceState = vi.fn();
  const page = { hash: `#${fragment}`, pathname: '/app/', search: '' };
  const answer = auth.finishSignIn(page, { state: { plan: 'x' }, replaceState });
  return { answer, replaceState };
}
const good = (state: string | null, more = '') =>
  `state=${state}&access_token=secret&token_type=Bearer&expires_in=3599&scope=${auth.SCOPE}${more}`;

describe('the way to Google', () => {
  it('asks for the picked files only, and comes back to this page', () => {
    const url = leave();
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'token',
      client_id: 'client',
      redirect_uri: 'https://a.example/app/',
      scope: 'https://www.googleapis.com/auth/drive.file',
      state: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(leave().searchParams.get('state')).not.toBe(url.searchParams.get('state'));
  });

  it('refuses without a configuration', async () => {
    vi.stubEnv('VITE_GOOGLE_API_KEY', '');
    expect(auth.cloudConfigured()).toBe(false);
    expect(() => leave()).toThrow('not-configured');
  });
});

describe('the way back', () => {
  it('takes the token out of the address and hands back where to go on', () => {
    const state = leave('drive:1').searchParams.get('state');
    const { answer, replaceState } = comeBack(good(state));
    expect(answer).toEqual({ status: 'ok', returnTo: 'drive:1' });
    expect(replaceState).toHaveBeenCalledWith({ plan: 'x' }, '', '/app/');
    expect(auth.currentToken()).toBe('secret');
  });

  it('leaves any other address alone', () => {
    for (const fragment of ['', 'plan', 'error=1']) {
      const { answer, replaceState } = comeBack(fragment);
      expect(answer).toEqual({ status: 'none' });
      expect(replaceState).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['a foreign state', () => good('0'.repeat(32)), 'state'],
    ['a refusal', (s: string) => `state=${s}&error=access_denied`, 'denied'],
    ['another error', (s: string) => `state=${s}&error=server_error`, 'other'],
    ['files not ticked', (s: string) => `state=${s}&access_token=t&expires_in=9&scope=openid`, 'denied'],
    ['no lifetime', (s: string) => `state=${s}&access_token=t&scope=${auth.SCOPE}`, 'other'],
  ])('takes no token from %s', (_, fragment, kind) => {
    const state = leave().searchParams.get('state') ?? '';
    const { answer, replaceState } = comeBack(fragment(state));
    expect(answer).toMatchObject({ status: 'error', error: { kind } });
    expect(replaceState).toHaveBeenCalled();
    expect(auth.currentToken()).toBeNull();
    expect(JSON.stringify(answer)).not.toContain('secret');
  });

  it('accepts one answer once', () => {
    const state = leave().searchParams.get('state');
    comeBack(good(state));
    expect(comeBack(good(state)).answer).toMatchObject({ status: 'error', error: { kind: 'state' } });
  });
});

describe('the token', () => {
  const signIn = () => comeBack(good(leave().searchParams.get('state')));

  it('survives a reload and ends a minute early', async () => {
    signIn();
    await reload();
    expect(auth.currentToken()).toBe('secret');
    vi.advanceTimersByTime((3599 - 61) * 1000);
    expect(auth.currentToken()).toBe('secret');
    vi.advanceTimersByTime(2000);
    expect(auth.currentToken()).toBeNull();
    expect([...session.values()].join()).not.toContain('secret');
  });

  it('is gone after signing out', async () => {
    signIn();
    auth.forgetToken();
    expect(auth.currentToken()).toBeNull();
    await reload();
    expect(auth.currentToken()).toBeNull();
  });
});
