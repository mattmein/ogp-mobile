import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { FakeDrive, type FakeFile } from '../tests/support/fakeDrive';
import { playGoogle } from './google';

test.use({ serviceWorkers: 'block' });

const NOON = '2027-07-10T12:00:00+02:00';
let drive: FakeDrive;
let file: FakeFile;

test.beforeEach(() => {
  drive = new FakeDrive();
  const text = readFileSync('tests/fixtures/plans/raised-bed.de.ogp', 'utf8');
  file = drive.addFile('Garten.ogp', text, { anna: 'writer', berta: 'writer' });
  file.openToApp = false; // until somebody picks it
});

const cloud = () => JSON.parse(drive.text(file.id));
const amounts = (): number[] =>
  Object.values<{ records: { quantity: number; date: string }[] }>(cloud().harvest_logs)
    .flatMap((history) => history.records)
    .filter((record) => record.date === '2027-07-10')
    .map((record) => record.quantity)
    .sort((a, b) => a - b);

/** First start on a device: sign in, pick the file, see it saved. */
async function openShared(
  context: BrowserContext,
  user: string,
  expected = 'Gespeichert',
): Promise<Page> {
  await playGoogle(context, { drive, user, picks: file });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(NOON));
  await page.goto('./');
  file.openToApp = true;
  await page.getByRole('button', { name: 'Aus Google Drive öffnen' }).click();
  // The app may see the file already when another device of the test has picked it.
  const listed = page.getByRole('dialog').getByRole('button', { name: /^Garten\.ogp/ });
  await listed.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Garten');
  await expect(status(page)).toHaveText(expected);
  await page.getByRole('tab', { name: 'Ernte' }).click();
  return page;
}
const status = (page: Page) => page.getByRole('status');
const enter = async (page: Page, amount: string) => {
  await page.getByRole('button', { name: 'Ernte eintragen: Radieschen' }).click();
  await page.getByLabel('Menge').fill(amount);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};
const openEntry = async (page: Page) => {
  await page.getByRole('button', { name: /^Radieschen/ }).click();
  await page.locator('.entry').first().click();
};

test('picks a plan in Google’s dialog', async ({ context }) => {
  await playGoogle(context, { drive, user: 'anna', picks: file });
  const page = await context.newPage();
  await page.goto('./');
  await page.getByRole('button', { name: 'Aus Google Drive öffnen' }).click();
  // Nothing is open to the app yet, so the dialog comes at once.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Garten');
  await expect(page).not.toHaveURL(/access_token/);
});

test('opens the newest content when somebody saves in that moment', async ({ context }) => {
  await playGoogle(context, { drive, user: 'anna', picks: file });
  const page = await context.newPage();
  await page.goto('./');
  const newer = cloud();
  newer.objects.find((o: { object_type: string }) => o.object_type === 'RAISED_BED').name = 'Neues Beet';
  drive.onRequest = (request) => {
    if (request.kind !== 'download') return;
    drive.onRequest = () => {};
    drive.write(file.id, JSON.stringify(newer), 'berta');
  };
  await page.getByRole('button', { name: 'Aus Google Drive öffnen' }).click();
  await expect(status(page)).toHaveText('Gespeichert');
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await expect(page.getByRole('dialog')).toContainText('Neues Beet');
});

test('two devices and the desktop change one plan', async ({ context, browser }) => {
  const anna = await openShared(context, 'anna');
  const other = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
  const berta = await openShared(other, 'berta');

  await enter(anna, '1');
  await expect(status(anna)).toHaveText('Gespeichert');
  const plan = cloud();
  plan.metadata.description = 'changed on the desktop';
  drive.write(file.id, JSON.stringify(plan), 'anna');

  await enter(berta, '2');
  await expect(status(berta)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([1, 2]);
  expect(cloud().metadata.description).toBe('changed on the desktop');
  await expect(berta.getByRole('button', { name: /^Radieschen/ })).toContainText('2027: 3 kg');
  await other.close();
});

test('an entry waits for the network', async ({ context }) => {
  const page = await openShared(context, 'anna');
  drive.fail = () => 'before';
  await enter(page, '4');
  await expect(status(page)).toHaveText('1 noch nicht gespeichert');
  expect(amounts()).toEqual([]);
  drive.fail = () => undefined;
  await page.reload();
  await expect(status(page)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([4]);
});

test('does not leave the app for Google without a network', async ({ context }) => {
  await playGoogle(context, { drive, user: 'anna', picks: file });
  const page = await context.newPage();
  await page.goto('./');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Aus Google Drive öffnen' }).click();
  await expect(page.getByRole('alert')).toHaveText('Keine Verbindung.');
});

test('an expired sign-in keeps the entry and comes back to the plan', async ({ context }) => {
  const page = await openShared(context, 'anna');
  await page.clock.setFixedTime(new Date('2027-07-10T14:00:00+02:00'));
  await enter(page, '5');
  await expect(status(page)).toHaveText('1 noch nicht gespeichert');
  await status(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Garten');
  await expect(status(page)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([5]);
});

test('offers to repeat what the desktop has overwritten', async ({ context }) => {
  const page = await openShared(context, 'anna');
  const opened = drive.text(file.id);
  await enter(page, '6');
  await expect(status(page)).toHaveText('Gespeichert');
  drive.write(file.id, opened, 'anna');
  await page.reload();
  await expect(status(page)).toHaveText('Bitte ansehen');
  await status(page).click();
  await expect(page.getByRole('dialog')).toContainText('6 kg');
  await page.getByRole('button', { name: 'Wieder eintragen' }).click();
  await expect(status(page)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([6]);
});

test('asks when two people change the same entry', async ({ context, browser }) => {
  const anna = await openShared(context, 'anna');
  await enter(anna, '7');
  await expect(status(anna)).toHaveText('Gespeichert');
  const other = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
  const berta = await openShared(other, 'berta');
  await openEntry(berta);
  await berta.getByLabel('Menge').fill('8');
  await berta.getByRole('button', { name: 'Speichern' }).click();
  await expect(status(berta)).toHaveText('Gespeichert');

  await openEntry(anna);
  await anna.getByLabel('Menge').fill('9');
  await anna.getByRole('button', { name: 'Speichern' }).click();
  await expect(status(anna)).toHaveText('Bitte ansehen');
  expect(amounts()).toEqual([8]);
  await status(anna).click();
  await expect(anna.getByRole('dialog')).toContainText('8 kg');
  // The sign-in has run out while the question was open: the answer counts all the same.
  await anna.clock.setFixedTime(new Date('2027-07-10T14:00:00+02:00'));
  await anna.getByRole('button', { name: 'Meine übernehmen' }).click();
  await expect(anna.getByRole('dialog')).toHaveCount(0);
  await expect(status(anna)).toHaveText('1 noch nicht gespeichert');
  await status(anna).click();
  await expect(status(anna)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([9]);
  await other.close();
});

test('notices that the desktop has undone a correction', async ({ context }) => {
  const page = await openShared(context, 'anna');
  await enter(page, '1');
  await expect(status(page)).toHaveText('Gespeichert');
  const opened = drive.text(file.id);
  await openEntry(page);
  await page.getByLabel('Menge').fill('12,5');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(status(page)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([12.5]);
  drive.write(file.id, opened, 'anna');
  await page.reload();
  await expect(status(page)).toHaveText('Bitte ansehen');
  await status(page).click();
  await expect(page.getByRole('dialog')).toContainText(/12,5 kg.*1 kg/s);
  await page.getByRole('button', { name: 'Wieder eintragen' }).click();
  await expect(status(page)).toHaveText('Gespeichert');
  expect(amounts()).toEqual([12.5]);
});

test('offers nothing to enter to somebody who may only look', async ({ context }) => {
  file.rights.anna = 'reader';
  const page = await openShared(context, 'anna', 'Nur Leserechte in Google Drive');
  await expect(page.getByText('Du darfst diese Datei nur ansehen.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Ernte eintragen/ })).toHaveCount(0);
});

test('a stored plan that does not open leaves the way to the others free', async ({ context }) => {
  const page = await openShared(context, 'anna');
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('ogp-mobile');
        open.onsuccess = () => {
          const store = open.result.transaction('plans', 'readwrite').objectStore('plans');
          store.getAll().onsuccess = ({ target }) => {
            const [plan] = (target as IDBRequest).result;
            store.put({ ...plan, baseText: 'kaputt' }).onsuccess = resolve;
          };
        };
      }),
  );
  await page.reload();
  await expect(page.getByText('Das ist keine Plandatei von Open Garden Planner.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Garten/ })).toBeVisible();
});

test('says inside the sheet that an entry could not be stored', async ({ context }) => {
  const page = await openShared(context, 'anna');
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await page.getByRole('button', { name: 'Ernte eintragen: Radieschen' }).click();
  await page.getByLabel('Menge').fill('3');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'Der Speicher auf diesem Gerät ist voll.',
  );
});
