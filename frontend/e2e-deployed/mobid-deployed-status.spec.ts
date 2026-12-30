import { expect, test } from '@playwright/test';

async function expectCardImagesLoaded(cards: ReturnType<import('@playwright/test').Page['locator']>, label: string): Promise<void> {
  const cardCount = await cards.count();
  expect(cardCount, `${label} expected at least 1 card`).toBeGreaterThan(0);
  const images = cards.locator('img');
  const imgCount = await images.count();
  expect(imgCount, `${label} cards are missing <img> elements (fallback icon rendered)`).toBe(cardCount);
  for (let i = 0; i < imgCount; i++) {
    const img = images.nth(i);
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(
        async () =>
          img.evaluate((el) => {
            const image = el as HTMLImageElement;
            return image.complete && image.naturalWidth > 0;
          }),
        { message: `${label} image #${i + 1} failed to load` },
      )
      .toBe(true);
  }
}

test.describe('Marketplace browsing', () => {
  test('Live and Upcoming auction switcher shows seeded auctions', async ({ page }) => {
    await page.goto('/');
    const main = page.getByRole('main');
    const liveButton = page.getByRole('button', { name: 'Live Auctions' });
    const upcomingButton = page.getByRole('button', { name: 'Upcoming Auctions' });
    const count = page.getByText(/\d+ auctions?/);
    const cards = main.locator('a.auction-card');

    // 1. Live Auctions tab renders seeded live listings with working images.
    await liveButton.click();
    await expect(page.getByRole('heading', { name: 'Live Auctions' })).toBeVisible();
    await expect(liveButton).toHaveClass(/\bactive\b/);
    await expect(count).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
    await expect(cards.first()).toBeVisible();
    await expectCardImagesLoaded(cards, 'Live auction');

    // 2. Upcoming Auctions tab renders seeded upcoming listings with working images.
    await upcomingButton.click();
    await expect(page.getByRole('heading', { name: 'Upcoming Auctions' })).toBeVisible();
    await expect(upcomingButton).toHaveClass(/\bactive\b/);
    await expect(count).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
    await expect(cards.first()).toContainText('Starting Price');
    await expectCardImagesLoaded(cards, 'Upcoming auction');

    // 3. Return to Live Auctions and confirm live listings reappear.
    await liveButton.click();
    await expect(page.getByRole('heading', { name: 'Live Auctions' })).toBeVisible();
    await expect(liveButton).toHaveClass(/\bactive\b/);
    await expect(count).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
    await expect(cards.first()).toBeVisible();
  });
});