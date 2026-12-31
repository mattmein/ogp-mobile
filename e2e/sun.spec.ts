import { expect, type Page, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.clock.setFixedTime(new Date('2027-06-10T12:00:00+02:00'));
  await page.goto('./');
});

const open = (page: Page, plan: string) => page.locator('input[type=file]').setInputFiles(`tests/fixtures/plans/${plan}.ogp`);
const button = (page: Page) => page.getByRole('button', { name: 'Sonnenstunden' });
const key = (page: Page) => page.getByRole('img', { name: /^Sonnenstunden: / });

test('shows the hours of sun of a month, and remembers that they are wanted', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => {
    // The service worker fetches everything ahead for use without a network.
    if (!request.serviceWorker()) loaded.push(request.url());
  });
  await open(page, 'family-garden.de');
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.pv-plant.is-active').first()).toBeVisible();
  expect(loaded.filter((url) => /\/map-/.test(url))).toEqual([]);

  await button(page).click();
  await expect(key(page)).toHaveAccessibleName('Sonnenstunden: 0–2, 2–4, 4–6, 6–8, 8–10, 10–12, 12–14, 14–16, 16+');
  await expect(page.locator('.legend')).toContainText('15. Juni');
  await expect(page.locator('.pv-sun path').first()).toBeAttached();
  await expect(page.locator('.pv-label-hours').first()).toBeVisible();
  // The colours of the work would look like those of the sun.
  await expect(page.locator('.pv-plant.is-active')).toHaveCount(0);

  await page.locator('.strip').getByRole('button', { name: /^Dezember 2027/ }).click();
  await expect(page.locator('.legend')).toContainText('15. Dez.');
  await expect(key(page)).toHaveAccessibleName('Sonnenstunden: 0–2, 2–4, 4–6, 6–8');

  await page.reload();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(key(page)).toBeVisible();

  await button(page).click();
  await expect(page.locator('.pv-sun')).toHaveCount(0);
  await expect(page.locator('.legend')).toContainText('Juni 2027');
  await expect(page.locator('.pv-plant.is-active').first()).toBeVisible();
});

test('keeps beds and plants within reach on the sun map', async ({ page }) => {
  await open(page, 'family-garden.de');
  await button(page).click();
  await expect(key(page)).toBeVisible();
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Hochbeet 1/ }).click();
  await expect(page.locator('.pv-aside')).toBeAttached();
  await page.waitForTimeout(700); // the plan moves to the bed
  const box = await page.locator('.map svg.pv-canvas').boundingBox();
  if (!box) throw new Error('no plan');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.info')).toContainText('Hochbeet 1');
});

test('says what is missing for the hours of sun', async ({ page }) => {
  await open(page, 'roofs');
  await button(page).click();
  await expect(page.locator('.legend')).toHaveText('Keine Sonnenstunden: Im Plan fehlt der Standort.');
  await expect(page.locator('.pv-sun')).toHaveCount(0);
});
