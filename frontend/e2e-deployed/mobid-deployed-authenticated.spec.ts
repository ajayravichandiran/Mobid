import { expect, test, type Page } from '@playwright/test';

const TEST_PASSWORD = process.env.MOBID_TEST_PASSWORD ?? '';
const BUYER_EMAIL = process.env.MOBID_BUYER_EMAIL ?? 'buyer1@mobid.test';
const SELLER_EMAIL = process.env.MOBID_SELLER_EMAIL ?? 'seller1@mobid.test';
const ADMIN_EMAIL = process.env.MOBID_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.MOBID_ADMIN_PASSWORD ?? '';
const ALLOW_LIVE_BIDS = process.env.MOBID_ALLOW_LIVE_BIDS === '1';

async function loginAs(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/auth');
  await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);

  const loginResponsePromise = page.waitForResponse((res) => {
    const req = res.request();
    return req.method() === 'POST' && /\/auth\/login$/.test(new URL(res.url()).pathname);
  });
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  const loginResponse = await loginResponsePromise;
  expect(loginResponse.status()).toBe(200);
  await expect(page).not.toHaveURL(/\/auth$/);
}

test.describe('Authenticated role flows', () => {
  test('Buyer can sign in and view live auction bidding controls', async ({ page }, testInfo) => {
    test.skip(!TEST_PASSWORD, 'Set MOBID_TEST_PASSWORD to run buyer checks.');

    await loginAs(page, BUYER_EMAIL, TEST_PASSWORD);
    await page.goto('/');

    const liveCard = page
      .getByRole('main')
      .locator('a.auction-card')
      .filter({ hasText: 'MoBid Test Seed: Live Headphones' });
    await expect(liveCard).toBeVisible();
    await liveCard.click();

    await expect(page).toHaveURL(/\/tabs\/tab1\/auction\/.+/);
    await expect(page.getByRole('heading', { name: 'Place Your Bid' })).toBeVisible();
    const bidMinButton = page.getByRole('button', { name: /Bid Minimum/i });
    const customBidButton = page.getByRole('button', { name: 'Place Custom Bid' });
    await expect(bidMinButton).toBeVisible();
    await expect(customBidButton).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bid History' })).toBeVisible();

    if (ALLOW_LIVE_BIDS && testInfo.project.name === 'Desktop Chrome') {
      const totalBidsLocator = page.getByText(/Total Bids:\s*\d+/);
      const beforeText = await totalBidsLocator.innerText();
      const beforeCount = Number(beforeText.match(/\d+/)?.[0] ?? '0');

      await expect(bidMinButton).toBeEnabled();
      const bidResponsePromise = page.waitForResponse((res) => {
        const req = res.request();
        return req.method() === 'POST' && /\/bids\b/.test(new URL(res.url()).pathname);
      });
      await bidMinButton.click();
      const bidResponse = await bidResponsePromise;
      expect(bidResponse.status()).toBeLessThan(300);

      await expect
        .poll(async () => {
          const text = await totalBidsLocator.innerText();
          return Number(text.match(/\d+/)?.[0] ?? '0');
        })
        .toBeGreaterThan(beforeCount);
    }
  });

  test('Seller can open Seller Dashboard and see seeded listings', async ({ page }) => {
    test.skip(!TEST_PASSWORD, 'Set MOBID_TEST_PASSWORD to run seller checks.');

    await loginAs(page, SELLER_EMAIL, TEST_PASSWORD);
    await page.getByRole('tab', { name: 'Profile' }).click();
    await page.getByRole('button', { name: /Seller Dashboard/i }).click();

    await expect(page.getByRole('banner').filter({ hasText: 'Seller Dashboard' })).toBeVisible();
    await expect(page.getByText(/MoBid Test Seed:/).first()).toBeVisible();
  });

  test('Admin can open /admin and inspect Overview, Verify, Auctions, and Orders', async ({
    page,
  }) => {
    test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'Set MOBID_ADMIN_EMAIL and MOBID_ADMIN_PASSWORD.');

    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto('/admin');

    await expect(page.getByRole('banner').filter({ hasText: 'Admin Ops' })).toBeVisible();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Gross Volume')).toBeVisible();
    await expect(page.getByText('Live Auctions')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bid Policies' })).toBeVisible();

    await page.getByRole('button', { name: /^Verify\b/ }).click();
    await expect(
      page.getByRole('heading', { name: 'MoBid Test Seed: Pending Running Shoes' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'MoBid Test Seed: Pending Home Lamp' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send Fair Price to Seller' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reject' }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Auctions', exact: true }).click();
    await expect(page.getByText('MoBid Test Seed: Live Headphones')).toBeVisible();

    await page.getByRole('button', { name: 'Orders', exact: true }).click();
    await expect(page.locator('.admin-shell')).toBeVisible();
  });
});