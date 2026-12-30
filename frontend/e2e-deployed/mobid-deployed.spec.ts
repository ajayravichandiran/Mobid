import { expect, test } from '@playwright/test';

test.describe('Desktop Chrome — Marketplace browsing', () => {
  test('Initial load and bottom-tab navigation', async ({ page }) => {
    // 1. Start from a fresh, unauthenticated browser state and open the deployed site through the seed test.
    await page.goto('/');
    await expect(page).toHaveTitle('MoBid');
    const homeTab = page.getByRole('tab', { name: 'Home' });
    await expect(homeTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tablist').last()).toContainText('Explore');
    for (const tab of ['Home', 'Explore', 'Sell', 'My Bids', 'Profile']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'Live Auctions' })).toBeVisible();
    await expect(page.getByText(/\d+ auctions/)).toBeVisible();

    // 2. Navigate Explore, My Bids, Profile, Sell, and Home using only the bottom tabs.
    await page.getByRole('tab', { name: 'Explore' }).click();
    await expect(page).toHaveURL(/\/tabs\/tab2$/);
    await expect(page.getByRole('main')).toBeVisible();

    await page.getByRole('tab', { name: 'My Bids' }).click();
    await expect(page.getByRole('banner').filter({ hasText: 'My Bids' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Login Required' })).toBeVisible();

    await page.getByRole('tab', { name: 'Profile' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to MoBid' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Login / Register' })).toBeVisible();

    await page.getByRole('tab', { name: 'Sell' }).click();
    await expect(page.getByRole('heading', { name: 'Create an Auction' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Product Name *' })).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'Description *' })).toHaveValue('');

    await page.getByRole('tab', { name: 'Home' }).click();
    await expect(homeTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'Live Auctions' })).toBeVisible();
  });
});
