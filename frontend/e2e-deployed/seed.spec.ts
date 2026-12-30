import { expect, test } from '@playwright/test';

test.describe('MoBid deployed smoke seed', () => {
  test('seed', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('ion-tab-button').first()).toBeVisible();
  });
});
