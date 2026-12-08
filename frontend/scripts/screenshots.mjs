// README screenshots from a running stack with the seed data (`make seed`).
//   node scripts/screenshots.mjs [baseUrl]   (default http://localhost:8088)
// Writes ../docs/screenshots/*.png.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:8088';
const out = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const shot = (page, name) => page.screenshot({ path: `${out}${name}.png` });
const settle = (page, ms = 800) => page.waitForTimeout(ms);

async function signIn(page) {
  await page.goto(`${base}/`);
  await page.getByRole('button', { name: /Try the live demo/ }).first().click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  await page.waitForLoadState('networkidle'); // let the rotated refresh cookie land before any reload
}

async function openBoard(page) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Boards' }).click();
  await page.locator('main a[href^="/b/"]').first().click();
  await page.locator('[data-list-id]').first().waitFor();
  await settle(page);
}

const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
await desktop.goto(`${base}/`);
await settle(desktop, 1200);
await shot(desktop, 'landing');

await signIn(desktop);
await settle(desktop);
await shot(desktop, 'home');

await openBoard(desktop);
await shot(desktop, 'board');
for (const view of ['Table', 'Calendar', 'Timeline', 'Dashboard']) {
  await desktop.getByRole('button', { name: `${view} view`, exact: true }).click();
  await settle(desktop, 1500);
  await shot(desktop, `view-${view.toLowerCase()}`);
}
await desktop.getByRole('button', { name: 'Board view', exact: true }).click();
await desktop.locator('[data-card-id] a').first().click();
await desktop.getByRole('dialog').waitFor();
await settle(desktop);
await shot(desktop, 'card');
await desktop.keyboard.press('Escape');
await desktop.getByRole('button', { name: /Automation/ }).first().click();
await desktop.getByRole('dialog').waitFor();
await settle(desktop);
await shot(desktop, 'automation');
await desktop.keyboard.press('Escape');

const slug = await desktop.evaluate(() => document.querySelector('a[href^="/w/"]')?.getAttribute('href')?.split('/')[2]);
await desktop.goto(`${base}/w/${slug}/admin`);
await desktop.getByRole('heading', { name: 'Insights' }).waitFor();
await settle(desktop, 1200);
await shot(desktop, 'admin');

const dark = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
await signIn(dark);
await openBoard(dark);
await shot(dark, 'board-dark');

const phone = await browser.newPage({ ...devices['Pixel 7'] });
await signIn(phone);
await phone.goto(dark.url());
await phone.getByRole('heading', { level: 2 }).first().waitFor();
await settle(phone);
await shot(phone, 'mobile');

await browser.close();
console.log(`Screenshots in ${out}`);
