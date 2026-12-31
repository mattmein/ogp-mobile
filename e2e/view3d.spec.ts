import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.clock.setFixedTime(new Date('2027-07-10T12:00:00+02:00'));
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/plans/family-garden.de.ogp');
});

const canvas = (page: Page) => page.getByRole('img', { name: 'Gartenplan in 3D' });
const to3D = async (page: Page) => {
  await page.getByRole('button', { name: 'Plan in 3D' }).click();
  await expect(canvas(page)).toBeVisible();
};
/** `below`: how far below the middle, as a share of the height. */
const tapMiddle = async (page: Page, below = 0) => {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('no canvas');
  await canvas(page).tap({ position: { x: box.width / 2, y: box.height * (0.5 + below) } });
};
/** Lets the view come to rest, then compares what is on the screen. */
const picture = async (page: Page) => {
  await page.waitForTimeout(700);
  return (await canvas(page).screenshot()).toString('base64');
};

test('switches the plan between 2D and 3D, and loads 3D only when asked', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => {
    // The service worker fetches everything ahead for use without a network.
    if (!request.serviceWorker()) loaded.push(request.url());
  });
  await expect(page.getByRole('button', { name: 'Plan in 2D' })).toHaveAttribute('aria-pressed', 'true');
  expect(loaded.filter((url) => url.includes('PlanView3D'))).toEqual([]);
  await to3D(page);
  await expect(page.getByRole('button', { name: 'Plan in 3D' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.map svg.pv-canvas')).toHaveCount(0);
  await page.getByRole('button', { name: 'Plan in 2D' }).click();
  await expect(page.locator('.map svg.pv-canvas')).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);
});

test('draws the season and turns with a finger', async ({ page }) => {
  await to3D(page);
  const july = await picture(page);
  await page.getByRole('button', { name: /^Januar 2027/ }).click();
  expect(await picture(page)).not.toBe(july);
  // The month leaves the view alone; fitted anew it is a little closer, as plants are lower now.
  await page.getByRole('button', { name: 'Einpassen' }).click();
  const january = await picture(page);

  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('no canvas');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.info')).toHaveCount(0); // a turn is no tap
  const turned = await picture(page);
  expect(turned).not.toBe(january);
  await page.getByRole('button', { name: 'Einpassen' }).click();
  expect(await picture(page)).toBe(january);
});

test('shows one bed and tells what stands in it', async ({ page }) => {
  await to3D(page);
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Hochbeet 1/ }).click();
  await page.waitForTimeout(700);
  await tapMiddle(page);
  await expect(page.locator('.info')).toContainText('Hochbeet 1');
  await page.locator('.info').getByRole('button', { name: 'Ernte eintragen' }).click();
  await page.getByLabel('Menge').fill('2');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.info')).toContainText('2027: 2 kg');
});

test('looks and taps through the glass of a greenhouse', async ({ page }) => {
  const plan = JSON.parse(readFileSync('tests/fixtures/plans/family-garden.de.ogp', 'utf8'));
  const named = (name: string) => plan.objects.find((o: { name?: string }) => o.name === name);
  const [house, bed] = [plan.objects.find((o: { object_type: string }) => o.object_type === 'GREENHOUSE'), named('Hochbeet 1')];
  const xs = (bed.points ?? [{ x: bed.x }, { x: bed.x + bed.width }]).map((p: { x: number }) => p.x);
  const ys = (bed.points ?? [{ y: bed.y }, { y: bed.y + bed.height }]).map((p: { y: number }) => p.y);
  house.x = Math.min(...xs) - 40;
  house.y = Math.min(...ys) - 40;
  house.width = Math.max(...xs) - Math.min(...xs) + 80;
  house.height = Math.max(...ys) - Math.min(...ys) + 80;
  await page.getByRole('button', { name: 'Zu deinen Plänen' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'glas.ogp', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)),
  });
  await to3D(page);
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Hochbeet 1/ }).click();
  await page.waitForTimeout(700);
  await tapMiddle(page);
  await expect(page.locator('.info')).toContainText('Hochbeet 1');
});

/** How often the page asks to draw within a moment. */
const framesOf = (page: Page) =>
  page.evaluate(async () => {
    let count = 0;
    const real = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => {
      count += 1;
      return real.call(window, callback);
    };
    await new Promise((done) => setTimeout(done, 600));
    window.requestAnimationFrame = real;
    return count;
  });

test('stands still when nobody touches it', async ({ page }) => {
  await to3D(page);
  await page.waitForTimeout(1500);
  expect(await framesOf(page)).toBe(0);
});

test('works without a network', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright cannot take WebKit offline with a service worker');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await to3D(page);
});

test('says so when the device has no 3D', async ({ page }) => {
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith('webgl') ? null : Reflect.apply(real, this, [kind, ...rest]);
    } as typeof real;
  });
  await page.getByRole('button', { name: 'Plan in 3D' }).click();
  await expect(page.getByText('Dieses Gerät kann die 3D-Ansicht nicht darstellen.')).toBeVisible();
  await page.getByRole('button', { name: 'Plan in 2D' }).click();
  await expect(page.locator('.map svg.pv-canvas')).toBeVisible();
});

test('takes over colours given on the desktop, also in 2D', async ({ page }) => {
  await page.getByRole('button', { name: 'Zu deinen Plänen' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/plans/roofs.ogp');
  const fills = () => page.locator('.map .pv-house').evaluateAll((all) => [...new Set(all.map((el) => getComputedStyle(el).fill))]);
  await expect.poll(fills).toEqual(expect.arrayContaining(['rgb(61, 107, 140)', 'rgb(68, 84, 106)']));
  expect(await fills()).toHaveLength(3); // and the app's own for all the others
});

const cinema = (page: Page) => page.getByRole('button', { name: 'Kino', exact: true });
const grown = (page: Page) => expect(page.locator('.pv')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });

test('grows a finer garden on request and remembers that', async ({ page }) => {
  // The graphics card's own complaints, such as a pattern it cannot read, are only written down.
  const complaints: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /three|webgl|shader/i.test(message.text())) complaints.push(message.text());
  });
  await to3D(page);
  await expect(cinema(page)).toHaveAttribute('aria-pressed', 'false');
  const plain = await picture(page);
  await cinema(page).tap();
  await expect(cinema(page)).toHaveAttribute('aria-pressed', 'true');
  await grown(page);
  const july = await picture(page);
  expect(july).not.toBe(plain);
  await page.getByRole('button', { name: /^Januar 2027/ }).click();
  await grown(page);
  expect(await picture(page)).not.toBe(july);

  await page.reload();
  await expect(cinema(page)).toHaveAttribute('aria-pressed', 'true');
  await grown(page);
  expect(complaints).toEqual([]);
  await cinema(page).tap();
  await expect(cinema(page)).toHaveAttribute('aria-pressed', 'false');
});

test('answers a finger and comes to rest in the cinema view, too', async ({ page }) => {
  await to3D(page);
  await cinema(page).tap();
  await grown(page);
  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Hochbeet 1/ }).click();
  await grown(page);
  await page.waitForTimeout(700);
  await tapMiddle(page, 0.06); // one looks at it from lower down, so the bed is there
  await expect(page.locator('.info')).toContainText('Hochbeet 1');
  await grown(page);
  await expect.poll(() => framesOf(page), { timeout: 15_000 }).toBe(0);
});

test.describe('on a sharp screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('leaves something out where the cinema view is too slow', async ({ page }) => {
    test.slow(); // the point of it
    await to3D(page);
    await cinema(page).tap();
    await grown(page);
    const sharpness = () => canvas(page).evaluate((el) => (el as HTMLCanvasElement).width / el.clientWidth);
    await page.evaluate(() => {
      const real = window.requestAnimationFrame;
      window.requestAnimationFrame = (callback) => real.call(window, () => setTimeout(() => callback(performance.now()), 80));
    });
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('no canvas');
    await page.mouse.move(box.x + 60, box.y + box.height / 2);
    await page.mouse.down();
    await expect(async () => {
      await page.mouse.move(box.x + 60 + Math.random() * 90, box.y + box.height / 2, { steps: 4 });
      expect(await sharpness()).toBeCloseTo(1.25, 1);
    }).toPass({ timeout: 40_000, intervals: [50] });
    await page.mouse.up();
    await cinema(page).tap(); // the plain view is as sharp as ever
    await expect.poll(sharpness).toBeCloseTo(2, 1);
  });
});
