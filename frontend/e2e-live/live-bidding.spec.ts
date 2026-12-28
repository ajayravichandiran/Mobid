import { expect, test, type Page } from '@playwright/test';

const API_URL = process.env.API_URL || 'http://127.0.0.1:5000';

async function registerBuyer(page: Page, tag: string) {
  const unique = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const email = `mobid.${tag}.${unique}@example.com`;
  const password = `MoBidTest#${unique}`;

  await page.goto('/');
  await page.locator('ion-tab-button', { hasText: 'Profile' }).click();
  await page.locator('ion-button', { hasText: /Login \/ Register/i }).click();
  await expect(page.locator('.auth-card h2')).toBeVisible();

  if (!(await page.locator('#name').isVisible())) {
    await page.locator('.switch button').click();
  }

  await page.fill('#name', `Buyer ${tag.toUpperCase()}`);
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.locator('ion-button.auth-submit').click();

  await expect
    .poll(async () => {
      const hasToken = await page.evaluate(() => Boolean(sessionStorage.getItem('bidmob_token')));
      if (hasToken) return 'logged-in';
      if (await page.locator('.bm-banner.is-error').isVisible()) return 'error';
      const heading = (await page.locator('.auth-card h2').textContent())?.trim() ?? '';
      if (heading === 'Welcome Back!') return 'needs-login';
      return 'pending';
    })
    .not.toBe('pending');

  if (await page.locator('.bm-banner.is-error').isVisible()) {
    const errText = await page.locator('.bm-banner.is-error').innerText();
    throw new Error(`Registration failed: ${errText}`);
  }

  const hasToken = await page.evaluate(() => Boolean(sessionStorage.getItem('bidmob_token')));
  if (!hasToken) {
    await page.fill('#email', email);
    await page.fill('#password', password);
    const submitBtn = page.locator('ion-button.auth-submit');
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();
  }

  await expect
    .poll(() => page.evaluate(() => Boolean(sessionStorage.getItem('bidmob_token'))))
    .toBe(true);
}

test('two live buyers bid against each other with real-time Socket.IO sync', async ({ browser, request }) => {
  const res = await request.get(`${API_URL}/api/auctions?status=live`);
  expect(res.ok(), 'Backend must be running on http://localhost:5000').toBeTruthy();

  const body = await res.json();
  const liveAuctions = Array.isArray(body) ? body : (body.data ?? []);
  expect(
    liveAuctions.length,
    'Need at least 1 LIVE auction in PostgreSQL before running the live bidding test',
  ).toBeGreaterThan(0);

  const auctionId = liveAuctions[0].id;
  const auctionPath = `/tabs/tab1/auction/${auctionId}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const buyerA = await contextA.newPage();
  const buyerB = await contextB.newPage();

  for (const [label, p] of [['buyerA', buyerA], ['buyerB', buyerB]] as const) {
    p.on('requestfailed', req =>
      console.error(`[${label} requestfailed] ${req.method()} ${req.url()} -> ${req.failure()?.errorText}`),
    );
    p.on('console', msg => {
      if (msg.type() === 'error') console.error(`[${label} console.error] ${msg.text()}`);
    });
  }

  try {
    await registerBuyer(buyerA, 'a');
    await registerBuyer(buyerB, 'b');

    await Promise.all([buyerA.goto(auctionPath), buyerB.goto(auctionPath)]);
    await expect(buyerA.getByText('Live updates connected')).toBeVisible();
    await expect(buyerB.getByText('Live updates connected')).toBeVisible();

    const historyBefore = await buyerA.locator('.history-row').count();
    const priceBefore = (await buyerB.locator('.price-val').innerText()).trim();

    const bidBtnA = buyerA.locator('ion-button', { hasText: /Bid Minimum/i });
    await expect(bidBtnA).toBeEnabled();
    await bidBtnA.click();
    await expect(buyerA.locator('.bid-panel .bm-banner.is-success')).toBeVisible();

    if (historyBefore === 0) {
      await expect(buyerA.locator('.history-row')).toHaveCount(1);
      await expect(buyerB.locator('.history-row')).toHaveCount(1);
    } else {
      await expect(buyerA.locator('.price-val')).not.toHaveText(priceBefore);
    }

    const priceAfterA = (await buyerA.locator('.price-val').innerText()).trim();
    await expect(buyerB.locator('.price-val')).toHaveText(priceAfterA);

    const bidBtnB = buyerB.locator('ion-button', { hasText: /Bid Minimum/i });
    await expect(bidBtnB).toBeEnabled();
    await bidBtnB.click();
    await expect(buyerB.locator('.bid-panel .bm-banner.is-success')).toBeVisible();

    await expect(buyerB.locator('.price-val')).not.toHaveText(priceAfterA);
    const priceAfterB = (await buyerB.locator('.price-val').innerText()).trim();

    await expect(buyerA.locator('.price-val')).toHaveText(priceAfterB);
    await expect.poll(() => buyerA.locator('.history-row').count()).toBeGreaterThanOrEqual(2);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
