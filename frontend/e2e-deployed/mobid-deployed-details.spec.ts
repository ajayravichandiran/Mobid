import { expect, test } from '@playwright/test';

test.describe('Auction details browsing', () => {
  test('Live auction shows bid panel and bid history', async ({ page }) => {
    await page.goto('/');
    const liveCard = page
      .getByRole('main')
      .locator('a.auction-card')
      .filter({ hasText: 'MoBid Test Seed: Live Headphones' });
    await expect(liveCard).toBeVisible();
    await liveCard.click();

    await expect(page).toHaveURL(/\/tabs\/tab1\/auction\/.+/);
    await expect(
      page.getByRole('heading', { name: 'MoBid Test Seed: Live Headphones' }),
    ).toBeVisible();
    await expect(page.getByText(/Total Bids:\s*[1-9]\d*/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Place Your Bid' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bid History' })).toBeVisible();
  });

  test('Upcoming auction hides bidding panel and shows scheduled notice', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Upcoming Auctions' }).click();
    const firstUpcoming = page.getByRole('main').locator('a.auction-card').first();
    await expect(firstUpcoming).toContainText('Starting Price');
    const title = (await firstUpcoming.locator('h3').innerText()).trim();
    await firstUpcoming.click();

    await expect(page).toHaveURL(/\/tabs\/tab1\/auction\/.+/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByRole('banner').filter({ hasText: 'Upcoming Auction' })).toBeVisible();
    await expect(page.getByText(/Verified & scheduled/i)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Place Your Bid' })).toBeHidden();
  });
});