import { expect, test } from '@playwright/test';

test.describe('Marketplace browsing', () => {
  test('Search, price filters, sorting, and empty results with seeded auctions', async ({ page }) => {
    await page.goto('/');
    const main = page.getByRole('main');
    const resultCount = page.getByText(/\d+ auctions?/);
    const cards = main.locator('a.auction-card');
    const search = page.getByRole('searchbox', { name: 'Search auctions' });

    // 1. Wait for seeded live auctions to load.
    await expect(resultCount).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
    await expect(cards.first()).toBeVisible();

    // 2. Search for an unmatched phrase and verify zero-result empty state.
    await search.fill('no-such-auction-zzq987');
    await expect(search).toHaveValue('no-such-auction-zzq987');
    await expect(resultCount).toHaveText(/^\s*0\s+auctions\s*$/);
    await expect(page.getByText('No live auctions match your current filters.')).toBeVisible();
    await expect(cards).toHaveCount(0);

    // 3. Clear search and confirm live auctions return.
    await search.fill('');
    await expect(search).toHaveValue('');
    await expect(resultCount).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
    await expect(cards.first()).toBeVisible();

    // 4. Apply a valid price range (1000..10000) matching only Model Car (5000).
    const minimumPrice = page.getByRole('spinbutton', { name: 'Minimum price' });
    const maximumPrice = page.getByRole('spinbutton', { name: 'Maximum price' });
    await minimumPrice.fill('1000');
    await maximumPrice.fill('10000');
    await maximumPrice.blur();
    await expect(resultCount).toHaveText(/^\s*1\s+auction\s*$/);
    await expect(cards.filter({ hasText: 'MoBid Test Seed: Model Car' })).toHaveCount(1);
    await expect(cards.filter({ hasText: 'MoBid Test Seed: Live Headphones' })).toHaveCount(0);
    await expect(cards.filter({ hasText: 'MoBid Test Seed: Designer Watch' })).toHaveCount(0);

    // 5. Verify min > max triggers the validation message, then clear both to restore results.
    await maximumPrice.fill('500');
    await maximumPrice.blur();
    await expect(
      page.getByText('Enter valid prices with at most two decimal places; minimum must not exceed maximum.'),
    ).toBeVisible();
    await expect(resultCount).toBeHidden();
    await expect(cards).toHaveCount(0);

    await minimumPrice.fill('');
    await maximumPrice.fill('');
    await maximumPrice.blur();
    await expect(resultCount).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
    await expect(cards.first()).toBeVisible();

    // 6. Select all sort options and confirm seeded live auctions stay visible.
    const sort = page.getByRole('combobox', { name: 'Sort' });
    for (const value of ['ending_soon', 'newest', 'lowest_price', 'highest_price']) {
      await sort.selectOption(value);
      await expect(sort).toHaveValue(value);
      await expect(resultCount).toHaveText(/^\s*[1-9]\d*\s+auctions?\s*$/);
      await expect(cards.first()).toBeVisible();
    }
  });
});