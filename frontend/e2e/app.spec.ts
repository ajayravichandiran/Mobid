import { expect, test } from '@playwright/test';

test('visits the app root url', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.mode-switcher')).toBeVisible();
  await expect(page.locator('ion-tab-button[tab="tab1"]')).toBeVisible();
});
