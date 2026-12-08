/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { tryDemo } from './helpers';

test('mobile smoke: landing, demo, board scrolls sideways, card opens full-screen', async ({ page }) => {
  await tryDemo(page);
  await page.goto('/w/acme-product');
  await page.getByRole('link', { name: /Sprint 24/ }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: 'To do' })).toBeVisible();

  // Nothing overflows the viewport except the board's own horizontal scroller.
  const docWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(docWidth).toBeLessThanOrEqual(page.viewportSize()!.width + 1);

  await page.locator('[data-card-id] a').first().click();
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  const box = await modal.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 2);
});
