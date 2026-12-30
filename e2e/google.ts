/** Plays Google for a browser: sign-in page, file dialog, and Drive from tests/support. */
import type { BrowserContext, Request } from '@playwright/test';
import type { FakeDrive, FakeFile } from '../tests/support/fakeDrive';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

/** Texts as a text, pictures as they are. */
const bodyOf = (request: Request) =>
  (request.headers()['content-type'] ?? '').startsWith('multipart/')
    ? new Uint8Array(request.postDataBuffer() ?? [])
    : (request.postData() ?? undefined);

export interface FakeGoogle {
  /** Whether the browser is signed in at Google, so that it can answer without a question. */
  isSignedIn: boolean;
  /** Whether its servers can be reached from where the phone is. */
  isThere: boolean;
  /** What the app has asked on its ways to Google. */
  asked: Record<string, string>[];
}

export async function playGoogle(
  context: BrowserContext,
  /** `folder`: what is picked when the app asks for a folder. */
  { drive, user, picks, folder }: { drive: FakeDrive; user: string; picks: FakeFile; folder?: FakeFile },
): Promise<FakeGoogle> {
  const google: FakeGoogle = { isSignedIn: true, isThere: true, asked: [] };
  await context.route('https://accounts.google.com/generate_204', (route) =>
    google.isThere ? route.fulfill({ status: 204 }) : route.abort(),
  );
  await context.route('https://accounts.google.com/o/oauth2/v2/auth?*', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    google.asked.push(Object.fromEntries(asked));
    const state = asked.get('state') ?? '';
    const isRefused = asked.get('prompt') === 'none' && !google.isSignedIn;
    if (!isRefused) google.isSignedIn = true;
    const answer = new URLSearchParams(
      // As Google has answered in December 2026.
      isRefused
        ? { state, error_subtype: 'access_denied', error: 'interaction_required' }
        : {
            access_token: `token-${user}`,
            token_type: 'Bearer',
            expires_in: '3599',
            scope: asked.get('scope') ?? '',
            state,
          },
    );
    const back = JSON.stringify(`${asked.get('redirect_uri')}#${answer}`);
    return route.fulfill({
      contentType: 'text/html',
      body: `<script>location.replace(${back})</script>`,
    });
  });

  await context.route('https://apis.google.com/js/api.js', (route) => {
    picks.openToApp = true; // picking a file is what grants the access
    const answers = [picks, folder ?? picks].map(({ id, name }) => ({ id, name }));
    return route.fulfill({
      contentType: 'text/javascript',
      body: `
        const chain = (more) => new Proxy(more, { get: (own, key, self) => own[key] ?? (() => self) });
        window.google = { picker: {
          DocsView: function (kind) { window.pickedKind = kind; return chain({}); },
          PickerBuilder: function () {
            let answer;
            return chain({
              setCallback(callback) { answer = callback; return this; },
              build: () => ({ dispose() {}, setVisible: async () => {
                const picked = ${JSON.stringify(answers)}[window.pickedKind === 'folders' ? 1 : 0];
                await fetch('https://www.googleapis.com/test/picked/' + picked.id);
                answer({ action: 'picked', docs: [picked] });
              } }),
            });
          },
        } };
        window.gapi = { load: (name, { callback }) => callback() };`,
    });
  });

  await context.route('https://www.googleapis.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const [, picked] = /\/test\/picked\/(.+)$/.exec(request.url()) ?? [];
    if (picked) {
      const file = drive.files.get(picked);
      if (file) file.openToApp = true;
      return route.fulfill({ status: 204, headers: CORS });
    }
    const response = await drive
      .fetch(request.url(), {
        method: request.method(),
        headers: request.headers(),
        body: bodyOf(request),
      })
      .catch(() => null);
    if (!response) return route.abort();
    return route.fulfill({
      status: response.status,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  return google;
}
