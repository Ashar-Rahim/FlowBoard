import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { tryDemo } from './helpers';

/** axe on every main route: no serious or critical violations. */
const seriousOnly = <T extends { impact?: string | null }>(violations: T[]) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

async function scan(page: import('@playwright/test').Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const bad = seriousOnly(results.violations) as typeof results.violations;
  const report = bad.map((v) => `${v.id} (${page.url()}): ${v.help}\n${v.nodes.map((n) => `  - ${n.target.join(' ')} ${n.failureSummary?.split('\n')[1] ?? ''}`).join('\n')}`).join('\n');
  expect(bad.length, report).toBe(0);
}

test('landing and sign-in pages', async ({ page }) => {
  for (const path of ['/', '/login', '/register', '/forgot-password']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await scan(page);
  }
});

test('signed-in routes', async ({ page }) => {
  test.setTimeout(120_000); // nine full axe scans
  await tryDemo(page);
  await scan(page);
  for (const path of ['/my-tasks', '/planner', '/settings/profile', '/settings/notifications', '/w/acme-product', '/w/acme-product/admin', '/w/acme-product/admin/members']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await scan(page);
  }
  // The board page.
  await page.goto('/w/acme-product');
  await page.getByRole('link', { name: /Sprint 24/ }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: 'To do' })).toBeVisible();
  await scan(page);
});
