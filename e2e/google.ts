/** Plays Google for a browser: sign-in page, file dialog, and Drive from tests/support. */
import type { BrowserContext } from '@playwright/test';
import type { FakeDrive, FakeFile } from '../tests/support/fakeDrive';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

export async function playGoogle(
  context: BrowserContext,
  { drive, user, picks }: { drive: FakeDrive; user: string; picks: FakeFile },
): Promise<void> {
  await context.route('https://accounts.google.com/o/oauth2/v2/auth?*', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const answer = new URLSearchParams({
      access_token: `token-${user}`,
      token_type: 'Bearer',
      expires_in: '3599',
      scope: asked.get('scope') ?? '',
      state: asked.get('state') ?? '',
    });
    const back = JSON.stringify(`${asked.get('redirect_uri')}#${answer}`);
    return route.fulfill({
      contentType: 'text/html',
      body: `<script>location.replace(${back})</script>`,
    });
  });

  await context.route('https://apis.google.com/js/api.js', (route) => {
    picks.openToApp = true; // picking a file is what grants the access
    return route.fulfill({
      contentType: 'text/javascript',
      body: `
        const chain = (more) => new Proxy(more, { get: (own, key, self) => own[key] ?? (() => self) });
        window.google = { picker: {
          DocsView: function () { return chain({}); },
          PickerBuilder: function () {
            let answer;
            return chain({
              setCallback(callback) { answer = callback; return this; },
              build: () => ({ dispose() {}, setVisible: () => setTimeout(() => answer(
                { action: 'picked', docs: [${JSON.stringify({ id: picks.id, name: picks.name })}] })) }),
            });
          },
        } };
        window.gapi = { load: (name, { callback }) => callback() };`,
    });
  });

  await context.route('https://www.googleapis.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const response = await drive
      .fetch(request.url(), {
        method: request.method(),
        headers: request.headers(),
        body: request.postData() ?? undefined,
      })
      .catch(() => null);
    if (!response) return route.abort();
    return route.fulfill({
      status: response.status,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
}
