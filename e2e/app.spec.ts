import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { expect, type Page, test } from '@playwright/test';
import { preview } from 'vite';

const PLAN = 'tests/fixtures/plans/raised-bed.de.ogp';
const showTab = (page: Page, name: 'Plan' | 'Kalender' | 'Ernte' | 'Tagebuch') =>
  page.getByRole('tab', { name }).click();

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => {
    throw error;
  });
  // Midday in a month in which this plan has something to do.
  await page.clock.setFixedTime(new Date('2027-05-10T12:00:00+02:00'));
});

const openPlan = async (page: Page, file = PLAN) => {
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Gartenplan');
};

test('reads a plan: calendar by month, for the garden and for one bed', async ({ page }) => {
  await openPlan(page);
  await showTab(page, 'Kalender');
  await expect(page.getByRole('button', { name: /^Mai 2027/ })).toHaveAttribute('aria-pressed', 'true');
  const garden = await page.locator('.activity .row').count();
  expect(garden).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button').nth(2).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.locator('.activity .row').count()).toBeLessThanOrEqual(garden);

  await page.getByRole('button', { name: /^März 2027/ }).click();
  await expect(page.getByRole('button', { name: /^März 2027/ })).toHaveAttribute('aria-pressed', 'true');
});

test('swipes the months over New Year and comes back to today', async ({ page }) => {
  await openPlan(page);
  const strip = page.locator('.strip');
  const january = strip.getByRole('button', { name: /^Januar 2028/ });
  await expect(page.locator('.year-name').filter({ hasText: '2027' })).toBeInViewport();
  await strip.evaluate((box) => box.scrollBy(box.clientWidth / 2, 0));
  await expect(january).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.year-name').filter({ hasText: '2028' })).toBeInViewport();
  await january.click();
  await expect(page.locator('.legend')).toContainText('Januar 2028');

  await strip.evaluate((box) => box.scrollBy(box.clientWidth, 0));
  await expect(january).not.toBeInViewport();
  await page.getByRole('button', { name: 'Heute' }).click();
  await expect(strip.getByRole('button', { name: /^Mai 2027/ })).toBeInViewport({ ratio: 1 });
  await expect(strip.getByRole('button', { name: /^Mai 2027/ })).toHaveAttribute('aria-pressed', 'true');
});

test('shows the year as bars, with the exact dates and the way into the plan', async ({ page }) => {
  await openPlan(page);
  await showTab(page, 'Kalender');
  await page.getByRole('button', { name: 'Jahr', exact: true }).click();
  const chart = page.locator('.chart-scroll');
  await expect(chart.locator('.bars').first()).toBeVisible();
  // The rows stay readable wherever the months are.
  await chart.evaluate((box) => box.scrollBy(box.clientWidth, 0));
  await expect(chart.locator('.bars-name').first()).toBeInViewport({ ratio: 1 });

  // The name, not the middle of the row: a row is as wide as all its years.
  await chart.locator('.bars-name', { hasText: 'Möhre' }).click();
  const dates = page.getByRole('dialog');
  await expect(dates).toContainText('Direkt säen');
  await expect(dates).toContainText('2028');
  await dates.locator('.row').first().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.legend')).toContainText('März 2028');
  await expect(page.locator('.legend button')).toContainText('Möhre');
  await expect(page.locator('.strip').getByRole('button', { name: /^März 2028/ })).toBeInViewport({ ratio: 1 });

  // A month in the head of the chart opens its list.
  await showTab(page, 'Kalender');
  await chart.getByRole('button', { name: 'Mai 2028' }).click();
  await expect(page.getByRole('heading', { name: 'Mai 2028' })).toBeVisible();
  await expect(chart).toHaveCount(0);
});

test('comes back with the views that were chosen last', async ({ page }) => {
  await openPlan(page);
  const isOn = (name: string) =>
    expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await isOn('Plan in 2D');
  await page.getByRole('button', { name: 'Plan in 3D' }).click();
  await showTab(page, 'Kalender');
  await isOn('Monat');
  await page.getByRole('button', { name: 'Jahr', exact: true }).click();
  // A month tapped in the chart opens its list, which is no change of the favourite view.
  await page.locator('.chart-scroll').getByRole('button', { name: 'Mai 2027' }).click();
  await isOn('Monat');

  await page.reload();
  await expect(page.getByRole('img', { name: 'Gartenplan in 3D' })).toBeVisible();
  await showTab(page, 'Kalender');
  await isOn('Jahr');
  await expect(page.locator('.chart-scroll .bars').first()).toBeVisible();
  await page.getByRole('button', { name: 'Monat', exact: true }).click();
  await showTab(page, 'Plan');
  await page.getByRole('button', { name: 'Plan in 2D' }).click();

  await page.reload();
  await isOn('Plan in 2D');
  await showTab(page, 'Kalender');
  await isOn('Monat');
});

test('gives every tab the whole width, also on a phone on its side', async ({ page }) => {
  await openPlan(page);
  const map = page.locator('.map');
  for (const size of [page.viewportSize() ?? { width: 0, height: 0 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    const widthOf = async (selector: string) => (await page.locator(selector).boundingBox())?.width;
    await showTab(page, 'Plan');
    expect(await widthOf('.map')).toBe(size.width);
    for (const tab of ['Kalender', 'Ernte', 'Tagebuch'] as const) {
      await showTab(page, tab);
      await expect(map).toBeHidden();
      expect(await widthOf('.pane.scroll')).toBe(size.width);
    }
    const tabs = await page.getByRole('tab').evaluateAll((all) => all.map((tab) => tab.getBoundingClientRect().top));
    expect(new Set(tabs).size).toBe(1);
  }
  await showTab(page, 'Kalender');
  await page.getByRole('button', { name: 'Jahr', exact: true }).click();
  expect((await page.locator('.chart-scroll').boundingBox())?.width).toBe(844);
  // The way into the plan has to bring the plan back.
  await page.locator('.bars-name', { hasText: 'Möhre' }).click();
  await page.getByRole('dialog').locator('.row').first().click();
  await expect(map).toBeVisible();
  await expect(page.locator('.legend button')).toContainText('Möhre');
});

test('shows a crop of the calendar in the plan', async ({ page }) => {
  await openPlan(page);
  await showTab(page, 'Kalender');
  await page.locator('.activity .row:enabled').first().click();
  await expect(page.locator('.map svg').first()).toBeVisible();
  await expect(page.locator('.legend button')).toBeVisible();
  await page.locator('.legend button').click();
  await expect(page.locator('.legend button')).toHaveCount(0);
});

test('enters, changes and deletes a harvest, and hands the file out unharmed', async ({ page }) => {
  await openPlan(page);
  await showTab(page, 'Ernte');
  const add = page.getByRole('button', { name: /^Ernte eintragen/ }).first();
  await add.click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('alert')).toHaveText('Bitte eine Menge größer als 0 eingeben.');
  await page.getByLabel('Menge').fill('2,5');
  await page.getByRole('radio', { name: 'g', exact: true }).check();
  await page.getByText('Qualität und Notiz').click();
  await page.getByLabel('Notiz').fill('süß & reif');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const exported = async () => {
    await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
    await page.locator('.status').click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Datei sichern' }).click();
    const path = await (await download).path();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    return readFileSync(path, 'utf8');
  };
  const before = JSON.parse(readFileSync(PLAN, 'utf8'));
  const after = JSON.parse(await exported());
  const records = (plan: { harvest_logs?: Record<string, { records: { id: string }[] }> }) =>
    Object.values(plan.harvest_logs ?? {}).flatMap((history) => history.records);
  const known = new Set(records(before).map((r) => r.id));
  const added = records(after).filter((r) => !known.has(r.id));
  expect(added).toMatchObject([{ quantity: 2.5, unit: 'g', date: '2027-05-10', notes: 'süß & reif' }]);
  for (const plan of [before, after]) {
    delete plan.harvest_logs;
    delete plan.garden_journal_notes;
  }
  expect(after).toEqual(before);

  const row = page.locator('.activity li').filter({ has: page.locator('.count') }).first();
  await row.locator('.row-open').click();
  await page.locator('.entry').first().click();
  await page.getByLabel('Menge').fill('3');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.entry').first()).toContainText('3 g');
  await page.locator('.entry').first().click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByText('Diesen Eintrag löschen?')).toBeVisible();
  await page.getByRole('button', { name: 'Löschen' }).click();
  expect(records(JSON.parse(await exported())).map((r) => r.id).sort()).toEqual([...known].sort());
});

test('taps a plant in the plan and harvests it', async ({ page }) => {
  await openPlan(page, 'tests/fixtures/plans/family-garden.de.ogp');
  const plan = JSON.parse(readFileSync('tests/fixtures/plans/family-garden.de.ogp', 'utf8'));
  const tree = plan.objects.find((o: { object_type: string }) => o.object_type === 'TREE');
  await page.locator(`[data-id="${tree.item_id}"]`).first().click();
  await expect(page.locator('.info h3')).not.toBeEmpty();
  await page.locator('.info').getByRole('button', { name: 'Ernte eintragen' }).click();
  await page.getByLabel('Menge').fill('12');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.info')).toContainText('2027: 12 kg');
});

test('opens the page of a plant, harvests there and goes back to the plan', async ({ page }) => {
  await openPlan(page, 'tests/fixtures/plans/family-garden.de.ogp');
  const plan = JSON.parse(readFileSync('tests/fixtures/plans/family-garden.de.ogp', 'utf8'));
  const tree = plan.objects.find((o: { object_type: string }) => o.object_type === 'TREE');
  await page.locator(`[data-id="${tree.item_id}"]`).first().click();
  // A tree in the lawn needs no word about beds.
  await expect(page.locator('.info')).toContainText(tree.metadata.plant_species.scientific_name);
  await expect(page.locator('.info')).not.toContainText('Beet');
  await page.locator('.info').getByRole('button', { name: 'Details' }).click();

  const details = page.locator('dialog.page');
  await expect(details).toBeVisible(); // its text is there a moment before it opens
  await expect(details).toContainText('Standort und Pflege');
  const screen = page.viewportSize();
  expect(await details.boundingBox()).toEqual({ x: 0, y: 0, width: screen?.width, height: screen?.height });
  await details.getByRole('button', { name: 'Ernte eintragen' }).click();
  await page.getByLabel('Menge').fill('12');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(details).toContainText('2027: 12 kg');
  await details.locator('.entry').first().click();
  await page.getByLabel('Menge').fill('13');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(details).toContainText('2027: 13 kg');
  await page.getByRole('button', { name: 'Zurück zum Plan' }).click();
  await expect(details).toHaveCount(0);
  await expect(page.locator('.info')).toContainText('2027: 13 kg');
});

test('keeps entries over a restart and comes back to the plan', async ({ page }) => {
  await openPlan(page);
  await showTab(page, 'Ernte');
  await page.getByRole('button', { name: 'Ernte eintragen: Radieschen' }).click();
  await page.getByLabel('Menge').fill('1');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await showTab(page, 'Ernte');
  await expect(page.getByRole('button', { name: /^Radieschen/ })).toContainText('2027: 1 kg');
  await expect(page.locator('.status')).toHaveText('Nicht gesichert');
  await page.getByRole('button', { name: 'Zu deinen Plänen' }).click();
  await expect(page.getByRole('heading', { name: 'Deine Pläne' })).toBeVisible();
});

test('refuses a file that is no plan', async ({ page }) => {
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles('package.json');
  await expect(page.getByRole('alert')).toHaveText('Das ist keine Plandatei von Open Garden Planner.');
});

test('speaks English', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('button', { name: 'Open file' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open file' })).toBeVisible();
});

test.describe('offline', () => {
  /** A server of its own that really goes away: WebKit fails to reload with `setOffline`. */
  test('starts and opens the example without a network', async ({ page }) => {
    const server = await preview({
      build: { outDir: 'dist-e2e' },
      preview: { port: 0, host: 'localhost' },
      logLevel: 'warn',
    });
    const { port } = server.httpServer.address() as AddressInfo;
    await page.goto(`http://localhost:${port}/`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await server.close();
    await expect(fetch(`http://localhost:${port}/`)).rejects.toThrow();
    await page.reload();
    await page.getByRole('button', { name: 'Beispielgarten ansehen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Beispielgarten');
    await expect(page.locator('.map svg').first()).toBeVisible();
  });
});

test('tells what happens with the data', async ({ page }) => {
  // Google asks for this address before it lets anyone sign in, so it must not move.
  const answer = await page.goto('./privacy.html');
  expect(answer?.ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Datenschutz', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Gartenplan' }).click();
  const link = page.getByRole('link', { name: 'Datenschutz' });
  const [opened] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  await expect(opened).toHaveURL(/\/privacy\.html$/);
  await expect(opened.getByRole('heading', { name: 'Datenschutz', exact: true })).toBeVisible();
});
