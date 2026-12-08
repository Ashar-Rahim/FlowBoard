import { expect, type Page } from '@playwright/test';

/** True when the tests run against a real backend (E2E_BASE_URL), not MSW. */
export const realBackend = !!process.env.E2E_BASE_URL;

export async function signUp(page: Page) {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  await page.goto('/register');
  await page.getByLabel('Full name').fill('E2E Tester');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Kanban-e2e-2026!');
  await page.getByRole('button', { name: /create account|sign up/i }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return email;
}

export async function tryDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Try the live demo/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /Good (morning|afternoon|evening)|Working late/ })).toBeVisible();
}
