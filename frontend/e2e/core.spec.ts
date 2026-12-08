import { expect, test } from '@playwright/test';
import { signUp } from './helpers';

test('sign up → create board → add lists and cards → drag → open card and comment', async ({ page }) => {
  await signUp(page);

  // A new account has no workspace yet.
  await page.getByRole('button', { name: 'Create workspace' }).first().click();
  const wsDialog = page.getByRole('dialog', { name: 'Create a workspace' });
  await wsDialog.getByLabel('Name').fill('E2E Team');
  await wsDialog.getByRole('button', { name: /^Create/ }).click();
  await expect(wsDialog).toBeHidden();

  await page.keyboard.press('b');
  const boardDialog = page.getByRole('dialog', { name: 'Create board' });
  await boardDialog.getByLabel('Board title').fill('Launch plan');
  await boardDialog.getByRole('button', { name: /^Create/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Launch plan' })).toBeVisible();

  // New boards start with To do / Doing / Done; add one of our own.
  for (const title of ['Ideas']) {
    const input = page.getByRole('textbox', { name: 'List title' });
    if (!(await input.isVisible())) await page.getByRole('button', { name: /Add (another|a) list/ }).click();
    await page.getByRole('textbox', { name: 'List title' }).fill(title);
    await page.getByRole('textbox', { name: 'List title' }).press('Enter');
    await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible();
  }
  await page.keyboard.press('Escape');

  const list = (name: string) => page.locator('[data-list-id]').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) });
  const ideas = list('To do');
  const shipped = list('Doing');
  await ideas.getByRole('button', { name: /Add a card/ }).click();
  await ideas.getByRole('textbox', { name: /card title/i }).fill('Write the README');
  await ideas.getByRole('textbox', { name: /card title/i }).press('Enter');
  await ideas.getByRole('textbox', { name: /card title/i }).press('Escape');
  // Draggable once the server has confirmed it (until then it has a temporary id).
  const card = ideas.locator('[aria-roledescription="draggable card"]', { hasText: 'Write the README' });
  await expect(card).toBeVisible();

  // Drag it to Doing with the mouse.
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const to = await shipped.boundingBox();
  if (!from || !to) throw new Error('missing layout');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
  await page.mouse.up();
  await expect(shipped.getByText('Write the README')).toBeVisible();

  // Open it and comment.
  await shipped.getByText('Write the README').click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByRole('heading', { name: 'Write the README' }).or(modal.getByRole('textbox', { name: /title/i }))).toBeVisible();
  const comment = modal.getByRole('textbox', { name: 'Write a comment' });
  await comment.click();
  await comment.fill('Looks good — shipping it.');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(modal.getByText('Looks good — shipping it.')).toBeVisible();
});
