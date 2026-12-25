// Renders the PNG icons from public/icon.svg: node tools/icons.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = await readFile('public/icon.svg', 'utf8');
// iOS and Android cut the corners themselves; a maskable icon also needs a safe margin.
const square = svg.replace(' rx="112"', '');
const masked = square.replace('viewBox="0 0 512 512"', 'viewBox="-51 -51 614 614"')
  .replace('<rect width="512" height="512"', '<rect x="-51" y="-51" width="614" height="614"');

const browser = await chromium.launch();
for (const [name, size, source] of [
  ['icon-180.png', 180, square],
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['icon-maskable-512.png', 512, masked],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw}</style>${source}`);
  await writeFile(`public/${name}`, await page.screenshot({ omitBackground: true }));
  await page.close();
}
await browser.close();
