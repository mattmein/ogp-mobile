import { beforeEach, describe, expect, it, vi } from 'vitest';

type Auth = typeof import('../src/cloud/auth');
let auth: Auth;
let session: Map<string, string>;
let device: Map<string, string>;

/** A page load: the module starts anew, what is stored stays. */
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
  device = new Map();
  const storage = (map: Map<string, string>) => ({
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  });
  vi.stubGlobal('sessionStorage', storage(session));
  vi.stubGlobal('localStorage', storage(device));
  await reload();
  return () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  };
});

function leave(returnTo?: string, more: { view?: unknown; isSilent?: boolean } = {}): URL {
  const assign = vi.fn();
  const replace = vi.fn();
  const page = { origin: 'https://a.example', pathname: '/app/', assign, replace };
  auth.startSignIn({ returnTo, ...more }, page);
  expect(more.isSilent ? assign : replace).not.toHaveBeenCalled();
  return new URL((more.isSilent ? replace : assign).mock.calls[0]?.[0]);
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
      prompt: 'select_account',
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
    expect(answer).toEqual({ status: 'ok', returnTo: 'drive:1', view: null, isSilent: false });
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

  it('survives the closed app and ends a minute early', async () => {
    signIn();
    session.clear();
    await reload();
    expect(auth.currentToken()).toBe('secret');
    vi.advanceTimersByTime((3599 - 61) * 1000);
    expect(auth.currentToken()).toBe('secret');
    vi.advanceTimersByTime(2000);
    expect(auth.currentToken()).toBeNull();
    expect([...session.values(), ...device.values()].join()).not.toContain('secret');
  });

  it('may come from another tab', async () => {
    signIn();
    vi.advanceTimersByTime(3600 * 1000);
    device.set('ogp-mobile.token', JSON.stringify({ value: 'newer', expiresAt: Date.now() + 3600_000 }));
    expect(auth.currentToken()).toBe('newer');
  });

  it.each(['null', '7', '{"value":1,"expiresAt":2}', '{"value":"x"}', 'kaputt'])('is not read from %s', (text) => {
    device.set('ogp-mobile.token', text);
    expect(auth.currentToken()).toBeNull();
  });

  it('is gone after signing out, with the account', async () => {
    signIn();
    auth.rememberEmail('anna@garten.example');
    auth.signOut();
    expect(auth.currentToken()).toBeNull();
    await reload();
    expect(auth.currentToken()).toBeNull();
    expect(auth.isSignedIn()).toBe(false);
    expect([...device.keys()]).toEqual([]);
    expect(leave().searchParams.get('prompt')).toBe('select_account');
  });
});

describe('staying signed in', () => {
  const signIn = (seconds = 3599) => {
    const answer = good(leave('drive:1').searchParams.get('state')).replace('3599', String(seconds));
    return comeBack(answer);
  };
  const hourLater = () => vi.advanceTimersByTime(3600 * 1000);

  it('asks Google without a question once the token has ended', async () => {
    expect(auth.canRenew()).toBe(false); // nobody has ever signed in
    signIn();
    auth.rememberEmail('anna@garten.example');
    expect(auth.canRenew()).toBe(false);
    hourLater();
    await reload();
    expect([auth.canRenew(), auth.isSignedIn()]).toEqual([true, true]);

    const view = { tab: 'harvest' };
    const url = leave('drive:1', { view, isSilent: true });
    expect(url.searchParams.get('prompt')).toBe('none');
    expect(url.searchParams.get('login_hint')).toBe('anna@garten.example');
    const { answer } = comeBack(good(url.searchParams.get('state')));
    expect(answer).toEqual({ status: 'ok', returnTo: 'drive:1', view, isSilent: true });
    expect(auth.currentToken()).toBe('secret');
    hourLater();
    expect(auth.canRenew()).toBe(true);
  });

  it.each([
    ['has said no', (state: string) => comeBack(`state=${state}&error_subtype=access_denied&error=interaction_required`)],
    ['has not answered', () => null],
  ])('does not try again after Google %s, until somebody signs in', async (_, answer) => {
    signIn();
    auth.rememberEmail('anna@garten.example');
    hourLater();
    const state = leave('drive:1', { isSilent: true }).searchParams.get('state') ?? '';
    const back = answer(state);
    if (back) expect(back.answer).toMatchObject({ status: 'error', isSilent: true, returnTo: 'drive:1' });
    await reload();
    expect([auth.canRenew(), auth.isSignedIn()]).toEqual([false, true]);

    const url = leave('drive:1');
    expect(url.searchParams.has('prompt')).toBe(false);
    expect(url.searchParams.get('login_hint')).toBe('anna@garten.example');
    comeBack(good(url.searchParams.get('state')));
    hourLater();
    expect(auth.canRenew()).toBe(true);
  });

  it('does not go in circles when tokens are short', () => {
    signIn(50);
    expect([auth.currentToken(), auth.canRenew()]).toEqual([null, false]);
  });

  it('does not start for a token that Google has refused', () => {
    signIn();
    auth.forgetToken();
    expect(auth.canRenew()).toBe(true); // a new one may do
    expect(auth.isSignedIn()).toBe(true);
  });

  it('finds out whether Google can be reached', async () => {
    const fetched = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetched);
    expect(await auth.isGoogleThere(1000)).toBe(true);
    expect(await auth.isGoogleThere(1000)).toBe(false);
    expect(fetched.mock.calls[0]?.[1]).toMatchObject({ mode: 'no-cors', credentials: 'omit' });
  });
});
