import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

const FOR_EVER = 9_999_999_999_999; // no higher level is tried before

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.clock.setFixedTime(new Date('2027-07-10T12:00:00+02:00'));
  // The lowest level of detail, unless a test asks for another: it is quick, and the same everywhere.
  await page.addInitScript((note) => {
    if (!localStorage.getItem('ogp-mobile.detail')) localStorage.setItem('ogp-mobile.detail', note);
  }, `0 ${FOR_EVER}`);
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/plans/family-garden.de.ogp');
});

const canvas = (page: Page) => page.getByRole('img', { name: 'Gartenplan in 3D' });
const to3D = async (page: Page) => {
  await page.getByRole('button', { name: 'Plan in 3D' }).click();
  await expect(canvas(page)).toBeVisible();
  await grown(page);
};
const view = (page: Page) => page.locator('.pv');
const grown = (page: Page) => expect(view(page)).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
/** A device that takes so many milliseconds for every picture, as far as the app can tell. */
const pretend = (page: Page, ms: number) =>
  page.evaluate((step) => {
    let now = 0;
    performance.now = () => (now += step);
  }, ms);
/** A small plan, as a runner without a graphics card draws the finest level very slowly. */
const openSmall = async (page: Page) => {
  await page.getByRole('button', { name: 'Zu deinen Plänen' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/plans/balcony.ogp');
};
const noteOf = (page: Page) => page.evaluate(() => localStorage.getItem('ogp-mobile.detail'));
const setNote = (page: Page, note: string) => page.evaluate((text) => localStorage.setItem('ogp-mobile.detail', text), note);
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

test('finds out how much detail the device can draw, and remembers it', async ({ page }) => {
  test.slow(); // where there is no graphics card
  await openSmall(page);
  await setNote(page, ' '); // as on a first visit
  await pretend(page, 1);
  await to3D(page);
  await expect(view(page)).toHaveAttribute('data-level', '4');
  await grown(page);
  expect(await noteOf(page)).toBe('4');

  // The plan and its 3D view are there again at once, but now everything takes long.
  await page.addInitScript(() => {
    let now = 0;
    performance.now = () => (now += 90);
  });
  await page.reload();
  await expect(view(page)).toHaveAttribute('data-level', '0', { timeout: 60_000 });
  await grown(page);
  expect(await noteOf(page)).toMatch(/^0 \d+$/);
});

test('draws a fine garden with its seasons, and lets a finger choose a bed', async ({ page }) => {
  test.slow();
  // The graphics card's own complaints, such as a pattern it cannot read, are only written down.
  const complaints: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /three|webgl|shader/i.test(message.text())) complaints.push(message.text());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setNote(page, `3 ${FOR_EVER}`);
  await pretend(page, 0.5);
  await to3D(page);
  await expect(view(page)).toHaveAttribute('data-level', '3');
  const july = await picture(page);
  await page.getByRole('button', { name: /^Januar 2027/ }).click();
  await grown(page);
  expect(await picture(page)).not.toBe(july);

  await page.getByRole('button', { name: 'Ganzer Garten' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Hochbeet 1/ }).click();
  await grown(page);
  await page.waitForTimeout(700);
  await tapMiddle(page);
  await expect(page.locator('.info')).toContainText('Hochbeet 1');
  await expect.poll(() => framesOf(page), { timeout: 15_000 }).toBe(0);
  expect(complaints).toEqual([]);
});

test('leaves something out where the view jerks under a finger', async ({ page }) => {
  test.slow();
  await openSmall(page);
  await setNote(page, `2 ${FOR_EVER}`);
  await pretend(page, 0.5);
  await to3D(page);
  await expect(view(page)).toHaveAttribute('data-level', '2');
  await page.evaluate(() => {
    const [clock, real] = [performance.now.bind(performance), window.requestAnimationFrame];
    let late = 0;
    performance.now = () => clock() + late;
    window.requestAnimationFrame = (callback) => real.call(window, (now) => {
      late += 80;
      callback(now);
    });
  });
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('no canvas');
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await expect(async () => {
    await page.mouse.move(box.x + 60 + Math.random() * 90, box.y + box.height / 2, { steps: 4 });
    // One level at a time, but the next one may follow before anybody looks.
    expect(await view(page).getAttribute('data-level')).toMatch(/^[01]$/);
  }).toPass({ timeout: 40_000, intervals: [50] });
  await page.mouse.up();
  expect(await noteOf(page)).toMatch(/^[01] \d+$/);
});

test.describe('on a sharp screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('is coarser only while it moves, and only where drawing takes long', async ({ page }) => {
    test.slow();
    await page.evaluate(() => {
      const { prototype } = WebGL2RenderingContext;
      const real = prototype.readPixels;
      prototype.readPixels = function (this: WebGL2RenderingContext, ...rest: unknown[]) {
        const begun = performance.now();
        while (performance.now() - begun < 60);
        Reflect.apply(real, this, rest);
      } as typeof real;
    });
    await to3D(page);
    const sharpness = () => canvas(page).evaluate((el) => (el as HTMLCanvasElement).width / el.clientWidth);
    expect(await sharpness()).toBeCloseTo(2, 1);
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('no canvas');
    await page.mouse.move(box.x + 60, box.y + box.height / 2);
    await page.mouse.down();
    await expect(async () => {
      await page.mouse.move(box.x + 60 + Math.random() * 90, box.y + box.height / 2, { steps: 4 });
      expect(await sharpness()).toBeCloseTo(1, 1);
    }).toPass({ timeout: 20_000, intervals: [50] });
    await page.mouse.up();
    await expect.poll(sharpness, { timeout: 20_000 }).toBeCloseTo(2, 1);
  });
});
