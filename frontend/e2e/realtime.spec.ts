import { expect, test } from '@playwright/test';
import { realBackend, tryDemo } from './helpers';

// Two browsers only share state through a real server; MSW lives inside each page.
test.skip(!realBackend, 'Needs a real backend: set E2E_BASE_URL.');

test('two browsers see each other’s changes in real time', async ({ browser }) => {
  const [a, b] = await Promise.all([browser.newContext(), browser.newContext()]);
  const [pa, pb] = await Promise.all([a.newPage(), b.newPage()]);
  const cspErrors: string[] = [];
  for (const p of [pa, pb]) p.on('console', (m) => /Content Security Policy/i.test(m.text()) && cspErrors.push(m.text()));
  await Promise.all([tryDemo(pa), tryDemo(pb)]);

  // The demo's workspace, via the sidebar (its slug differs between the seed and the mocks).
  await pa.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Boards' }).click();
  await pa.locator('main a[href^="/b/"]').first().click();
  await pa.waitForURL(/\/b\//);
  await expect(pa.locator('[data-list-id]').first()).toBeVisible();
  await pb.goto(pa.url());
  await expect(pb.locator('[data-list-id]').first()).toBeVisible();
  // Both connected.
  await expect(pa.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await expect(pb.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();

  const title = `Realtime ${Date.now()}`;
  const firstList = pa.locator('[data-list-id]').first();
  await firstList.getByRole('button', { name: /Add a card/ }).click();
  await firstList.getByRole('textbox', { name: /card title/i }).fill(title);
  await firstList.getByRole('textbox', { name: /card title/i }).press('Enter');

  // Shows up in the other browser without a reload.
  await expect(pb.getByText(title)).toBeVisible({ timeout: 10_000 });

  // Clean up: archive it from the second browser; it disappears from the first.
  await pb.getByText(title).hover();
  await pb.keyboard.press('c');
  await expect(pa.getByText(title)).toBeHidden({ timeout: 10_000 });
  expect(cspErrors).toEqual([]);
  await Promise.all([a.close(), b.close()]);
});
