import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

const PLAN = 'tests/fixtures/plans/seasons.ogp';

const openAt = async (page: Page, day: string, file = PLAN) => {
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.clock.setFixedTime(new Date(`${day}T12:00:00+02:00`));
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Gartenplan');
};
const showTab = (page: Page, name: 'Plan' | 'Kalender' | 'Ernte') => page.getByRole('tab', { name }).click();
const pickArea = async (page: Page, name: RegExp) => {
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};
/** The tab in front. */
const shown = (page: Page) => page.locator('.pane:not([hidden])');
const part = (page: Page, name: string) =>
  page.locator('.activity').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('lists each harvest of a tree to tick off, and its bloom to look at', async ({ page }) => {
  await openAt(page, '2027-06-20');
  await showTab(page, 'Kalender');
  const harvest = part(page, 'Ernten');
  await expect(harvest.locator('.row', { hasText: 'Feigenbaum' })).toContainText('15. Juni – 10. Juli');
  await expect(harvest.getByRole('checkbox', { name: 'Feigenbaum (Brown Turkey): Ernten erledigt' })).toBeVisible();

  await page.getByRole('button', { name: /^August 2027/ }).click();
  await expect(harvest.locator('.row', { hasText: 'Feigenbaum' })).toContainText('20. Aug. – 15. Okt.');
  await expect(harvest.locator('.row', { hasText: 'Pflaumenbaum' })).toContainText('10.–24. Aug.'); // felled on the 25th

  await page.getByRole('button', { name: /^Mai 2027/ }).click();
  const bloom = part(page, 'Blüte');
  await expect(bloom.locator('.row', { hasText: 'Kirschbaum' })).toHaveCount(0); // over in April
  await expect(bloom.locator('.row', { hasText: 'Apfelbaum' })).toContainText('20. Apr. – 8. Mai');
  await expect(bloom.getByRole('checkbox')).toHaveCount(0);
  await expect(page.locator('.activity').last()).toContainText('Blüte');
});

test('tells two varieties apart, down to the tree in the plan', async ({ page }) => {
  await openAt(page, '2027-10-05');
  await showTab(page, 'Kalender');
  const harvest = part(page, 'Ernten');
  await expect(harvest.locator('.row', { hasText: 'Apfelbaum (Elstar, Topaz)' })).toContainText('15. Sept.');
  await harvest.locator('.row', { hasText: 'Apfelbaum (Boskoop)' }).click();
  await expect(page.locator('.legend button')).toContainText('Apfelbaum (Boskoop)');
  await expect(page.locator('.map svg [style*="--act-"]')).toHaveCount(1);
});

test('leaves out what has no times', async ({ page }) => {
  await openAt(page, '2027-06-20');
  await showTab(page, 'Kalender');
  await expect(shown(page)).not.toContainText('Stachelbeere');
  await page.getByRole('button', { name: 'Jahr', exact: true }).click();
  await expect(page.locator('.bars-name', { hasText: 'Johannisbeere' })).toBeVisible();
  await expect(shown(page)).not.toContainText('Stachelbeere');
  await expect(shown(page)).not.toContainText('Himbeere');
});

test('shows fruit and nuts outside the beds on their own', async ({ page }) => {
  await openAt(page, '2027-06-20');
  // From the tree itself ...
  const apple = JSON.parse(readFileSync(PLAN, 'utf8')).objects[2];
  await page.locator(`[data-id="${apple.item_id}"]`).first().click();
  await page.locator('.info').getByRole('button', { name: 'Nur Obst & Nüsse' }).click();
  await expect(page.locator('.area')).toContainText('Obst & Nüsse');
  await showTab(page, 'Kalender');
  await expect(part(page, 'Ernten')).toContainText('Feigenbaum');
  await expect(shown(page)).not.toContainText('Erdbeere');
  await showTab(page, 'Ernte');
  await expect(shown(page)).toContainText('Stachelbeere'); // it can be harvested all the same
  await expect(shown(page).locator('.row', { hasText: 'Boskoop' })).toContainText('Apfelbaum 1');
  await expect(shown(page)).not.toContainText('Erdbeere');

  // ... and from the list of areas.
  await page.getByRole('button', { name: 'Obst & Nüsse', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ganzer Garten' }).click();
  await pickArea(page, /^Beerenbeet/);
  await expect(shown(page)).not.toContainText('Feigenbaum');
  await expect(shown(page)).toContainText('Erdbeere');
});

test('needs no frost dates for a harvest with days of its own', async ({ page }) => {
  await openAt(page, '2027-06-20', 'tests/fixtures/plans/seasons-no-frost.ogp');
  await showTab(page, 'Kalender');
  await expect(part(page, 'Ernten')).toContainText('Feigenbaum');
  await expect(page.locator('.note')).toHaveCount(1); // the vegetables still need them
});

test('says where times come from when an area has none', async ({ page }) => {
  await openAt(page, '2027-06-20', 'tests/fixtures/plans/food-forest.ogp');
  await showTab(page, 'Kalender');
  await pickArea(page, /^Obst & Nüsse/);
  await expect(shown(page)).toContainText('noch keine Zeiträume hinterlegt');
  await page.getByRole('button', { name: 'Jahr', exact: true }).click();
  await expect(shown(page)).toContainText('noch keine Zeiträume hinterlegt');
  await expect(page.locator('.bars-name')).toHaveCount(0);
});
