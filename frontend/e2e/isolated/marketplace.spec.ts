import { expect, ids, login, test } from './fixtures';

test('network isolation probes block backend, Razorpay and WebSockets before app navigation', async ({ page, mock }) => {
  expect(mock.blocked.filter(item => item.includes('__guard_probe')).length).toBe(5);
  expect(mock.violations).toEqual([]);
  await page.goto('/');
  await expect(page.getByText('Discover. Bid. Win.').first()).toBeVisible();
});

test('unexpected backend and external HTTP and WebSocket requests fail closed', async ({ page, mock }) => {
  await page.evaluate(async () => {
    await Promise.all([
      fetch('http://localhost:5000/api/not-implemented').catch(() => undefined),
      fetch('https://example.invalid/unexpected').catch(() => undefined),
    ]);
    await new Promise<void>(resolve => {
      const ws = new WebSocket('wss://example.invalid/unexpected');
      ws.onclose = () => resolve(); ws.onerror = () => resolve(); setTimeout(resolve, 2000);
    });
  });
  expect(mock.violations).toEqual(expect.arrayContaining([
    'unexpected GET http://localhost:5000/api/not-implemented',
    'unexpected GET https://example.invalid/unexpected',
    'unexpected websocket: wss://example.invalid/unexpected',
  ]));
  // The expected violations have been asserted; any subsequent violation still fails teardown.
  mock.violations.length = 0;
});

test('mobile login validates input, shows authentication errors and signs in', async ({ page }) => {
  await page.goto('/auth');
  await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeDisabled();
  await page.locator('#email').fill('buyer@example.invalid');
  await page.locator('#password').fill('wrong-password');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page.getByText('Invalid email or password.')).toBeVisible();
  await page.locator('#password').fill('synthetic-password');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page.getByText('Synthetic Buyer', { exact: true }).first()).toBeVisible();
  expect(page.viewportSize()?.width).toBeLessThan(500);
});

test('synthetic registration validates required fields and returns to login', async ({ page }) => {
  await page.goto('/auth');
  await page.getByRole('button', { name: 'Sign Up' }).click();
  await expect(page.getByRole('button', { name: 'Create Account', exact: true })).toBeDisabled();
  await page.locator('#name').fill('Synthetic Buyer');
  await page.locator('#email').fill('buyer@example.invalid');
  await page.locator('#password').fill('synthetic-password');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page.getByText('Account created! Please log in.')).toBeVisible();
});

test('browse, bid, save and remove a watchlist item', async ({ page, mock }) => {
  await login(page, 'buyer');
  await page.goto('/tabs/tab1');
  await page.getByRole('link', { name: /Synthetic Camera/ }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic Camera' })).toBeVisible();
  await page.locator('ion-button').filter({ hasText: 'Bid Minimum' }).click();
  await expect(page.getByText('Bid placed successfully!')).toBeVisible();
  expect(mock.bidCount).toBe(1);
  await page.locator('app-auction-watch-button ion-button').click();
  await expect(page.getByText('Auction saved successfully!')).toBeVisible();
  await page.goto('/watchlist');
  await expect(page.getByText('Synthetic Camera')).toBeVisible();
  await page.locator('ion-button').filter({ hasText: 'Remove' }).click();
  await expect(page.getByText('Nothing saved yet')).toBeVisible();
  expect(mock.saved).toBe(false);
});

test('auction and order empty and API error states recover on retry', async ({ page, mock }) => {
  await login(page, 'buyer');
  mock.emptyAuctions = true;
  await page.goto('/tabs/tab1');
  await expect(page.getByText('No live auctions match your current filters.')).toBeVisible();  mock.emptyOrders = true;
  await page.goto('/orders');
  await expect(page.getByText('No orders yet')).toBeVisible();
  mock.emptyOrders = false;
  mock.failOrders = true;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Could not load your orders.')).toBeVisible();
  mock.failOrders = false;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Synthetic Camera')).toBeVisible();
});

test('order history shows loading, empty, error and retry states', async ({ page, mock }) => {
  await login(page, 'buyer');
  mock.historyMode = 'loading';
  await page.goto(`/order-details/${ids.order}`);
  await expect(page.getByText('Loading order activity...')).toBeVisible();
  await expect(page.locator('.history-row strong').getByText('Order Created', { exact: true })).toBeVisible();
  mock.historyMode = 'empty';
  await page.reload();
  await expect(page.getByText('No order activity yet.')).toBeVisible();
  mock.historyMode = 'error';
  await page.reload();
  await expect(page.getByText('Could not load order activity.')).toBeVisible();
  mock.historyMode = 'normal';
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.history-row strong').getByText('Order Created', { exact: true })).toBeVisible();
});

test('seller ships and buyer confirms delivery, reviews and opens storefront', async ({ page, mock }) => {
  await login(page, 'seller');
  await page.goto(`/order-details/${ids.order}`);
  await page.locator('#carrier').fill('Synthetic Courier');
  await page.locator('#tracking').fill('TEST123');
  await page.locator('ion-button').filter({ hasText: 'Mark as Shipped' }).click();
  await expect(page.getByText('Shipment recorded successfully!')).toBeVisible();
  expect(mock.orderStatus).toBe('shipped');
  await login(page, 'buyer');
  await page.goto(`/order-details/${ids.order}`);
  await page.locator('ion-button').filter({ hasText: 'Confirm Item Received' }).click();
  await page.getByRole('button', { name: 'Yes, Received' }).click();
  await expect(page.getByText('Delivery confirmed successfully!')).toBeVisible();
  expect(mock.orderStatus).toBe('delivered');
  await page.locator('#seller-review').fill('Synthetic review');
  await page.locator('ion-button').filter({ hasText: 'Submit Seller Review' }).click();
  await expect(page.getByText('Thank you! Your review was submitted.')).toBeVisible();
  expect(mock.reviewed).toBe(true);
  await page.locator('ion-button').filter({ hasText: 'View Seller Storefront' }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic Seller' })).toBeVisible();
  await expect(page.locator('app-seller-storefront ion-card-title').getByText('Synthetic Camera')).toBeVisible();
  await page.locator('ion-button').filter({ hasText: 'View Auction' }).click();
  await expect(page.locator('app-auction-details h1').getByText('Synthetic Camera')).toBeVisible();
});
