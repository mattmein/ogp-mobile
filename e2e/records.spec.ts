import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { FakeDrive, type FakeFile } from '../tests/support/fakeDrive';
import { playGoogle } from './google';

test.use({ serviceWorkers: 'block' });

const PLAN = 'tests/fixtures/plans/family-garden.de.ogp';
const text = readFileSync(PLAN, 'utf8');
const tree: string = JSON.parse(text).objects.find((o: { object_type: string }) => o.object_type === 'TREE').item_id;
const ADD_TROUBLE = 'Schädling oder Krankheit eintragen';

let drive: FakeDrive;
let file: FakeFile;
let folder: FakeFile;
test.beforeEach(() => {
  drive = new FakeDrive();
  file = drive.addFile('Garten.ogp', text, { anna: 'writer' });
  folder = drive.addFolder('Garten', 'folder', [], { anna: 'writer' });
});
const cloud = () => JSON.parse(drive.text(file.id));

async function openShared(context: BrowserContext, status = 'Gespeichert'): Promise<Page> {
  await playGoogle(context, { drive, user: 'anna', picks: file, folder });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2027-07-10T12:00:00+02:00'));
  await page.goto('./');
  await page.getByRole('button', { name: 'Aus Google Drive öffnen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Garten\.ogp/ }).click();
  await expect(page.locator('.status')).toHaveText(status);
  return page;
}
const save = async (page: Page) => {
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};
const tapTree = (page: Page) => page.locator(`[data-id="${tree}"]`).first().click();
const journal = (page: Page) => page.getByRole('tab', { name: 'Tagebuch' }).click();

/** A picture as large as one of a phone. */
const picture = async (page: Page) => {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [3000, 2250];
    canvas.getContext('2d')?.fillRect(500, 500, 900, 900);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  return { name: 'IMG 1.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
};

test('notes a disease at a tree, and that it is over', async ({ context }) => {
  const page = await openShared(context);
  await tapTree(page);
  await page.locator('.info').getByRole('button', { name: ADD_TROUBLE }).click();
  await page.getByRole('radio', { name: 'Krankheit' }).check();
  await page.getByLabel('Name').fill('Monilia');
  await page.getByRole('radio', { name: 'hoch' }).check();
  await page.getByText('Behandlung und Notiz').click();
  await page.getByLabel('Behandlung').fill('Triebe ausschneiden');
  await save(page);
  await expect(page.locator('.info')).toContainText('Monilia');
  await expect(page.locator('.status')).toHaveText('Gespeichert');
  const records = () => cloud().pest_disease_logs[tree].records;
  expect(records()).toMatchObject([
    { date: '2027-07-10', entry_type: 'disease', name: 'Monilia', severity: 'high', resolved: false, treatment: 'Triebe ausschneiden' },
  ]);

  // The page of the plant lists it, too.
  await page.locator('.info').getByRole('button', { name: 'Details' }).click();
  await expect(page.locator('dialog.page')).toBeVisible();
  await page.locator('dialog.page').getByRole('button', { name: /^Monilia/ }).click();
  await page.getByLabel('Erledigt', { exact: true }).check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('dialog.page')).toContainText('erledigt');
  await page.getByRole('button', { name: 'Zurück zum Plan' }).click();
  await expect(page.locator('.info')).not.toContainText('Monilia');
  await expect.poll(() => records()[0].resolved).toBe(true);

  await journal(page);
  await expect(page.getByText('Im Moment nichts eingetragen.')).toBeVisible();
  await page.getByRole('button', { name: '1 erledigte zeigen' }).click();
  await page.getByRole('button', { name: /^Monilia/ }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByRole('button', { name: /^Monilia/ })).toHaveCount(0);
  await expect.poll(() => records()).toEqual([]);
});

test('starts in the journal and taps the plant that is ill', async ({ context }) => {
  const page = await openShared(context);
  await journal(page);
  await page.getByRole('button', { name: ADD_TROUBLE }).click();
  await expect(page.getByText('Tippe auf die Pflanze oder das Beet.')).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.locator('.legend')).toContainText('Juli 2027');
  await journal(page);
  await page.getByRole('button', { name: ADD_TROUBLE }).click();
  await tapTree(page);
  await save(page);
  // Nobody has to know what it is.
  await expect(page.locator('.info .alarm')).toContainText('Schädling');
});

test('pins a note to a place in the plan', async ({ context }) => {
  const page = await openShared(context);
  await journal(page);
  await page.getByRole('button', { name: 'Notiz eintragen' }).click();
  await tapTree(page);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Bitte etwas schreiben');
  await page.getByLabel('Was ist dir aufgefallen?').fill('Viele Hummeln');
  await save(page);
  await expect(page.locator('.pv-pin')).toHaveCount(1);
  await expect(page.locator('.status')).toHaveText('Gespeichert');
  const [note] = Object.values<{ id: string; scene_x: number; text: string }>(cloud().garden_journal_notes);
  expect(note).toMatchObject({ text: 'Viele Hummeln', date: '2027-07-10' });
  expect(cloud().objects.at(-1)).toMatchObject({ type: 'journal_pin', note_id: note?.id, x: note?.scene_x });

  await page.waitForTimeout(350); // sooner, this and the tap on the tree would be a double tap
  await page.locator('.pv-pin path').click();
  await expect(page.getByLabel('Was ist dir aufgefallen?')).toHaveValue('Viele Hummeln');
  await page.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.locator('.pv-pin')).toHaveCount(0);
  await expect.poll(() => cloud()).toEqual(JSON.parse(text));
});

test('puts a photo beside the plan once somebody has shown the folder', async ({ context }) => {
  const page = await openShared(context);
  await tapTree(page);
  await page.locator('.info').getByRole('button', { name: 'Notiz eintragen' }).click();
  const field = page.getByRole('group', { name: 'Foto' });
  // One opens the camera, the other one the pictures and files.
  await expect(field.getByLabel('Fotografieren')).toHaveAttribute('capture', 'environment');
  await expect(field.getByLabel('Foto wählen')).not.toHaveAttribute('capture');
  await field.getByLabel('Foto wählen').setInputFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no') });
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('Dieses Bild lässt sich nicht lesen.');
  await field.getByLabel('Fotografieren').setInputFiles(await picture(page));
  await expect(field.getByRole('img')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await save(page);

  const status = page.locator('.status');
  await expect(status).toHaveText('Ordner für Fotos wählen');
  expect(drive.tree('folder')).toEqual(['Garten.ogp']);
  await status.click();
  await page.getByRole('button', { name: 'Ordner wählen' }).click();
  await expect(status).toHaveText('Gespeichert');
  const [note] = Object.values<{ photo_path: string }>(cloud().garden_journal_notes);
  expect(note?.photo_path).toMatch(/^journal_photos\/[0-9a-f]{32}_2027-07-10\.jpg$/);
  expect(drive.tree('folder')).toEqual(['Garten.ogp', note?.photo_path]);

  await journal(page);
  await page.getByRole('button', { name: /Juli 2027/ }).last().click();
  await field.getByRole('button', { name: 'Foto groß zeigen' }).click();
  const large = page.locator('.photo-large');
  await expect(large).toBeVisible();
  expect(await large.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([2000, 1500]);
});

test('shows entries to somebody who may only look', async ({ context }) => {
  const plan = cloud();
  const record = { id: 'r', date: '2027-07-01', entry_type: 'pest', name: 'Blattläuse', severity: 'low', resolved: false, photo_path: 'pest_photos/x.jpg' };
  plan.pest_disease_logs = { [tree]: { target_id: tree, records: [record] } };
  drive.write(file.id, JSON.stringify(plan), 'desktop');
  file.rights.anna = 'reader';
  const page = await openShared(context, 'Nur Leserechte in Google Drive');
  await journal(page);
  await expect(page.getByRole('button', { name: ADD_TROUBLE })).toHaveCount(0);
  await page.getByRole('button', { name: /^Blattläuse/ }).click();
  await expect(page.getByRole('dialog')).toContainText('im Ordner „pest_photos“');
  await expect(page.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
});

test('a plan from the device takes entries, but no photos', async ({ page }) => {
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles(PLAN);
  await tapTree(page);
  await page.locator('.info').getByRole('button', { name: ADD_TROUBLE }).click();
  await expect(page.getByRole('dialog')).toContainText('Fotos gehen nur bei Plänen aus Google Drive.');
  await page.getByLabel('Name').fill('Frostspanner');
  await save(page);
  await page.reload();
  await journal(page);
  await expect(page.getByRole('button', { name: /^Frostspanner/ })).toBeVisible();
});
