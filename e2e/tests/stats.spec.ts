// The Stats page (prompt 11): what happened (the evidence store) and how
// Vault is doing (sys/metrics on every node), each chart with a table view.
import { test, expect } from '@playwright/test';

const card = (page, id: string) => page.locator('section').filter({ has: page.locator(`#${id}`) }).first();

test('stats: a refusal shows up in Vault\'s own words', async ({ page }) => {
  await page.goto('/#/cases');
  await page.getByRole('button', { name: 'Run case 7', exact: true }).click();
  await expect(page).toHaveURL(/#\/run\/run-7-/);
  await page.goto('/#/stats');
  await expect(card(page, 'st-reasons')).toContainText('CEILING_POLICY_DENIED', { timeout: 30_000 });
  await expect(card(page, 'st-answers').locator('svg')).toBeVisible();
});

test('stats: Vault telemetry from every node, with the numbers behind the chart', async ({ page }) => {
  await page.goto('/#/stats');
  await expect(page.getByRole('heading', { name: 'How Vault is doing', exact: true })).toBeVisible();
  for (const n of ['vault-1', 'vault-2', 'vault-3', 'vault-s']) await expect(card(page, 'st-nodes')).toContainText(n);
  const req = card(page, 'st-requests');
  await expect(req.locator('svg')).toBeVisible({ timeout: 30_000 });
  await req.getByText('Show the numbers').click();
  await expect(req.locator('table th', { hasText: 'vault-s (seal)' })).toBeVisible();
});

test('stats: a chart answers keyboard focus with a tooltip', async ({ page }) => {
  await page.goto('/#/stats');
  const svg = card(page, 'st-requests').locator('svg');
  await expect(svg).toBeVisible({ timeout: 30_000 });
  await svg.focus();
  await expect(card(page, 'st-requests').locator('.viz-tip')).toBeVisible();
});
