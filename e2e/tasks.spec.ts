import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { FakeDrive, type FakeFile } from '../tests/support/fakeDrive';
import { playGoogle } from './google';

test.use({ serviceWorkers: 'block' });

const text = readFileSync('tests/fixtures/plans/family-garden.de.ogp', 'utf8');
const bed: string = JSON.parse(text).objects.find((o: { name?: string }) => o.name === 'Hochbeet 1').item_id;
const TOMATO = 'solanum lycopersicum:transplant:2027';

let drive: FakeDrive;
let file: FakeFile;
test.beforeEach(() => {
  drive = new FakeDrive();
  file = drive.addFile('Garten.ogp', text, { anna: 'writer' });
});
const cloud = () => JSON.parse(drive.text(file.id));
const atDesktop = (keys: object) => drive.write(file.id, JSON.stringify({ ...cloud(), ...keys }), 'desktop');

async function openCalendar(context: BrowserContext, status = 'Gespeichert'): Promise<Page> {
  await playGoogle(context, { drive, user: 'anna', picks: file });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2027-05-10T12:00:00+02:00'));
  await page.goto('./');
  await page.getByRole('button', { name: 'Aus Google Drive öffnen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Garten\.ogp/ }).click();
  await expect(page.locator('.status')).toHaveText(status);
  await page.getByRole('tab', { name: 'Kalender' }).click();
  return page;
}
const box = (page: Page, name: string) => page.getByRole('checkbox', { name: `${name} erledigt`, exact: true });
const save = async (page: Page) => {
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};

test('ticks off what is done, and takes it back', async ({ context }) => {
  const page = await openCalendar(context);
  const tomato = box(page, 'Tomate: Auspflanzen');
  await expect(tomato).not.toBeChecked();
  await tomato.click();
  await expect(tomato).toBeChecked();
  await expect.poll(() => cloud().task_states).toEqual({ [TOMATO]: { status: 'done', done_date: '2027-05-10' } });
  expect(cloud().task_completions).toEqual([TOMATO]);

  // The year knows it, too.
  await page.getByRole('button', { name: 'Jahr', exact: true }).click();
  await page.locator('.bars-name', { hasText: 'Tomate' }).click();
  const sheet = page.getByRole('dialog').getByRole('checkbox', { name: 'Tomate: Auspflanzen erledigt' });
  await expect(sheet).toBeChecked();
  await sheet.click();
  await expect(sheet).not.toBeChecked();
  // As if nothing had been there.
  await expect.poll(() => cloud()).toEqual(JSON.parse(text));
});

test('writes down an own task for a bed, changes and deletes it', async ({ context }) => {
  const page = await openCalendar(context);
  await page.getByRole('button', { name: 'Aufgabe eintragen' }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('Bitte schreiben, was zu tun ist.');
  await page.getByLabel('Was ist zu tun?').fill('Tomaten anbinden');
  await page.getByLabel('Datum').fill('2027-05-20');
  await page.getByLabel('Beet').selectOption({ label: 'Hochbeet 1' });
  await save(page);
  await expect(box(page, 'Tomaten anbinden')).toBeVisible();
  await expect.poll(() => Object.values(cloud().manual_tasks ?? {})).toMatchObject([
    { date: '2027-05-20', title: 'Tomaten anbinden', bed_id: bed },
  ]);

  // The bed shows it in the plan until it is done.
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Hochbeet 1/ }).click();
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await page.locator(`[data-id="${bed}"]`).first().click({ position: { x: 4, y: 4 } });
  const card = page.locator('.info');
  await expect(card).toContainText('Tomaten anbinden');
  await card.getByRole('checkbox', { name: 'Tomaten anbinden erledigt' }).click();
  await expect(card).not.toContainText('Tomaten anbinden');

  await card.getByRole('button', { name: 'Aufgabe eintragen' }).click();
  await expect(page.getByLabel('Beet').locator('option:checked')).toHaveText('Hochbeet 1');
  await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click();

  await page.getByRole('tab', { name: 'Kalender' }).click();
  await expect(box(page, 'Tomaten anbinden')).toBeChecked();
  await page.getByRole('button', { name: /^Tomaten anbinden/ }).click();
  await page.getByLabel('Datum').fill('');
  await save(page);
  await expect(page.getByRole('button', { name: /^Tomaten anbinden/ })).toContainText('ohne Datum');
  await page.getByRole('button', { name: /^Tomaten anbinden/ }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(box(page, 'Tomaten anbinden')).toHaveCount(0);
  await expect.poll(() => cloud().manual_tasks).toBeUndefined();
});

test('shows what is overdue, and what the computer knows', async ({ context }) => {
  atDesktop({
    manual_tasks: {
      a: { id: 'a', date: '2027-03-01', title: 'Regentonne anschließen' },
      b: { id: 'b', date: '2027-03-02', title: 'Längst vergessen' },
    },
    task_states: { b: { status: 'dismissed' }, [TOMATO]: { status: 'done', done_date: '2027-05-02' } },
  });
  const page = await openCalendar(context);
  const late = page.locator('.activity', { has: page.getByRole('heading', { name: 'Überfällig' }) });
  await expect(late.getByRole('listitem').first()).toContainText('Regentonne anschließen');
  await expect(late.getByRole('listitem')).toHaveCount(4);
  await late.getByRole('button', { name: /weitere zeigen$/ }).click();
  expect(await late.getByRole('listitem').count()).toBeGreaterThan(4);
  await expect(page.getByText('Längst vergessen')).toHaveCount(0);
  await expect(box(page, 'Tomate: Auspflanzen')).toBeChecked();
});

test('several ticks in a row are not interrupted when the sign-in has ended', async ({ context }) => {
  const page = await openCalendar(context);
  let renewals = 0;
  page.on('request', (request) => {
    if (request.url().includes('prompt=none')) renewals++;
  });
  await page.clock.setFixedTime(new Date('2027-05-10T14:00:00+02:00'));
  const boxes = page.getByRole('checkbox', { checked: false });
  const before = await boxes.count();
  for (let n = 1; n <= 3; n++) {
    await boxes.first().click();
    await expect(boxes).toHaveCount(before - n);
    await page.waitForTimeout(500);
  }
  expect(renewals).toBe(0);
  await expect(page.locator('.status')).toHaveText('Gespeichert');
  expect(renewals).toBe(1);
  expect(Object.keys(cloud().task_states)).toHaveLength(3);
  await expect(page.getByRole('heading', { name: 'Mai 2027' })).toBeVisible();
});

test('offers to tick off again what the desktop has overwritten', async ({ context }) => {
  const page = await openCalendar(context);
  await box(page, 'Tomate: Auspflanzen').click();
  await expect.poll(() => cloud().task_completions).toEqual([TOMATO]);
  await expect(page.locator('.status')).toHaveText('Gespeichert');
  drive.write(file.id, text, 'desktop');
  await page.reload();
  await expect(page.locator('.status')).toHaveText('Bitte ansehen');
  await page.locator('.status').click();
  await expect(page.getByRole('dialog')).toContainText('Tomate: Auspflanzen');
  await expect(page.getByRole('dialog')).toContainText('erledigt am 10. Mai 2027');
  await page.getByRole('button', { name: 'Wieder abhaken' }).click();
  await expect.poll(() => cloud().task_completions).toEqual([TOMATO]);
});

test('lets somebody who may only look see the tasks, but not tick them', async ({ context }) => {
  atDesktop({ manual_tasks: { a: { id: 'a', date: '2027-05-12', title: 'Netz spannen', notes: 'Das feine' } } });
  file.rights.anna = 'reader';
  const page = await openCalendar(context, 'Nur Leserechte in Google Drive');
  await expect(box(page, 'Netz spannen')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Aufgabe eintragen' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Netz spannen/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Das feine');
  await expect(page.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
});
