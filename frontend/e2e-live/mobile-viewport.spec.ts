import { expect, test, type Page } from '@playwright/test';

const API_URL = process.env.API_URL || 'http://127.0.0.1:5000';

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));

  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
}

async function expectControlsFit(page: Page, selector: string) {
  const { viewportWidth, boxes } = await page.locator(selector).evaluateAll((elements) => ({
    viewportWidth: window.innerWidth,
    boxes: elements.map((element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    }),
  }));

  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(viewportWidth);
  }
  for (let index = 1; index < boxes.length; index += 1) {
    expect(boxes[index].left).toBeGreaterThanOrEqual(boxes[index - 1].right - 1);
  }
}

test('mobile viewport keeps auction controls and tab navigation usable', async ({ page, request }) => {
  const response = await request.get(
    `${API_URL}/api/auctions?status=live&sort=newest&limit=100`,
  );
  expect(response.ok(), 'Backend must be running and seeded with a live auction').toBeTruthy();

  const catalog = await response.json();
  const auction = catalog.data.find(
    (item: { title: string }) => item.title === 'Seeded Live Auction Item',
  );
  expect(auction, 'Run npm run seed:live before this test').toBeTruthy();

  await page.goto('/tabs/tab1');
  expect(page.viewportSize()?.width).toBeLessThan(500);
  await expectNoHorizontalOverflow(page);

  const liveToggle = page.getByRole('button', { name: 'Live Auctions' });
  const upcomingToggle = page.getByRole('button', { name: 'Upcoming Auctions' });
  await expect(liveToggle).toBeVisible();
  await expect(upcomingToggle).toBeVisible();
  await expectControlsFit(page, '.mode-switcher .mode-btn');

  await upcomingToggle.click();
  await expect(page.locator('.mode-btn.active')).toContainText('Upcoming Auctions');
  await expect(page.locator('.section-meta h2').first()).toContainText('Upcoming Auctions');
  await expectNoHorizontalOverflow(page);

  await liveToggle.click();
  await expect(page.locator('.mode-btn.active')).toContainText('Live Auctions');
  const auctionCard = page.locator(
    `a.auction-card[href="/tabs/tab1/auction/${auction.id}"]`,
  );
  await expect(auctionCard).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const tabs = [
    { id: 'tab1', path: '/tabs/tab1' },
    { id: 'tab2', path: '/tabs/tab2' },
    { id: 'my-bids', path: '/tabs/my-bids' },
    { id: 'profile', path: '/tabs/profile' },
  ];
  for (const tab of tabs) {
    await expect(page.locator(`ion-tab-button[tab="${tab.id}"]`)).toBeVisible();
    await page.locator(`ion-tab-button[tab="${tab.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${tab.path.replaceAll('/', '\\/')}$`));
    await expectNoHorizontalOverflow(page);
    await expectControlsFit(page, 'ion-tab-bar.bm-tab-bar ion-tab-button');
  }

  await page.goto(`/tabs/tab1/auction/${auction.id}`);
  await expect(page.getByRole('heading', { name: auction.title })).toBeVisible();
  await expect(page.locator('.bid-panel')).toBeVisible();
  await expect(page.locator('.bid-panel ion-button.bid-primary-btn')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
