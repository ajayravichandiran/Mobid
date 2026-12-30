import { expect, test, type ConsoleMessage, type Page, type Response } from '@playwright/test';

const TEST_PASSWORD = process.env.MOBID_TEST_PASSWORD ?? '';
const BUYER_EMAIL = process.env.MOBID_BUYER_EMAIL ?? 'buyer1@mobid.test';
const SELLER_EMAIL = process.env.MOBID_SELLER_EMAIL ?? 'seller1@mobid.test';
const ADMIN_EMAIL = process.env.MOBID_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.MOBID_ADMIN_PASSWORD ?? '';

function attachMonitors(page: Page, allowAdminMe403 = false) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const badResponses: string[] = [];
  const isAllowedAdminProbe = (url: string) =>
    allowAdminMe403 && /\/api\/admin\/me(?:\?|$)/.test(url);

  page.on('pageerror', (err) => pageErrors.push(err.message));

  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url ?? '';
    if (isAllowedAdminProbe(url) && /\b403\b/.test(msg.text())) return;
    consoleErrors.push(`${msg.text()} (${url || 'no-url'})`);
  });

  page.on('response', (res: Response) => {
    const status = res.status();
    if (status < 400) return;
    const url = res.url();
    if (status === 403 && isAllowedAdminProbe(url)) return;
    badResponses.push(`${status} ${res.request().method()} ${url}`);
  });

  return {
    assertClean(label: string) {
      expect(
        { pageErrors, consoleErrors, badResponses },
        `Unexpected runtime/network errors during ${label}`,
      ).toEqual({ pageErrors: [], consoleErrors: [], badResponses: [] });
    },
  };
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const issues = await page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) {
      found.push(
        `document: scrollWidth=${document.documentElement.scrollWidth} > clientWidth=${document.documentElement.clientWidth}`,
      );
    }
    for (const el of Array.from(document.querySelectorAll('ion-content'))) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const inner = el.shadowRoot?.querySelector('.inner-scroll') as HTMLElement | null;
      if (inner && inner.scrollWidth > inner.clientWidth + 1) {
        found.push(`ion-content: scrollWidth=${inner.scrollWidth} > clientWidth=${inner.clientWidth}`);
      }
    }
    return found;
  });
  expect(issues, `Horizontal overflow on ${label}`).toEqual([]);
}

async function assertLoadedImages(
  page: Page,
  selector: string,
  label: string,
  minCount = 1,
): Promise<void> {
  const countVisible = () =>
    page.evaluate(
      (sel) =>
        Array.from(document.querySelectorAll<HTMLImageElement>(sel)).filter(
          (img) => !img.closest('.ion-page-hidden'),
        ).length,
      selector,
    );

  if (minCount > 0) {
    await expect
      .poll(countVisible, {
        message: `${label}: expected at least ${minCount} visible image(s) matching ${selector}`,
      })
      .toBeGreaterThanOrEqual(minCount);
  }

  await expect
    .poll(
      () =>
        page.evaluate((sel) => {
          return Array.from(document.querySelectorAll<HTMLImageElement>(sel))
            .filter((img) => !img.closest('.ion-page-hidden'))
            .filter((img) => {
              const src = img.getAttribute('src') ?? '';
              const doubledOrigin = /^https?:\/\/[^/?#]+https?:\/\//i.test(src);
              return doubledOrigin || !img.complete || img.naturalWidth === 0;
            })
            .map((img) => ({
              src: img.getAttribute('src') ?? '',
              complete: img.complete,
              naturalWidth: img.naturalWidth,
            }));
        }, selector),
      { message: `${label}: broken or malformed images for ${selector}` },
    )
    .toEqual([]);
}

async function loginAs(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/auth', { waitUntil: 'domcontentloaded' });
  const emailBox = page.getByRole('textbox', { name: 'Email Address' });
  await emailBox.waitFor({ state: 'visible', timeout: 20000 });
  await emailBox.fill(email);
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

test.describe('Deployed health & regression checks (read-only)', () => {
  test('Public routes have no horizontal overflow, broken images, or runtime errors', async ({ page }) => {
    const monitors = attachMonitors(page, false);

    // Home (tab1)
    await page.goto('/');
    const firstCard = page.locator('.auction-card').first();
    await expect(firstCard).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Home (tab1)');
    await assertLoadedImages(page, '.auction-card img', 'Home (tab1)', 1);

    // Auction Details
    await firstCard.click();
    await expect(page).toHaveURL(/\/auction\//);
    await assertLoadedImages(page, 'ion-content img', 'Auction Details', 1);
    await assertNoHorizontalOverflow(page, 'Auction Details');

    // Explore (tab2)
    await page.goto('/');
    const exploreLoad = page
      .waitForResponse((r) => /\/api\/auctions/.test(r.url()), { timeout: 10000 })
      .catch(() => null);
    await page.locator('ion-tab-button').filter({ hasText: 'Explore' }).click();
    await exploreLoad;
    await assertNoHorizontalOverflow(page, 'Explore (tab2)');
    await assertLoadedImages(page, 'ion-content img', 'Explore (tab2)', 0);

    // Auth page
    await page.goto('/auth');
    await expect(page.getByRole('textbox', { name: 'Email Address' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Auth');

    monitors.assertClean('public routes');
  });

  test('Seller tab3 listing thumbnails load and Profile hides Admin Dashboard', async ({ page }) => {
    test.skip(!TEST_PASSWORD, 'Set MOBID_TEST_PASSWORD to run seller checks.');
    const monitors = attachMonitors(page, true);

    await loginAs(page, SELLER_EMAIL, TEST_PASSWORD);
    await page.locator('ion-tab-button').filter({ hasText: 'Sell' }).click();
    await expect(page.getByRole('heading', { name: 'My Listings' })).toBeVisible();
    await assertLoadedImages(page, '.recent-listings .listing-thumb img', 'Seller tab3 My Listings', 1);
    await assertNoHorizontalOverflow(page, 'Seller tab3');

    const adminProbe = page
      .waitForResponse((r) => /\/api\/admin\/me(?:\?|$)/.test(r.url()), { timeout: 10000 })
      .catch(() => null);
    await page.locator('ion-tab-button').filter({ hasText: 'Profile' }).click();
    await expect(page.getByRole('button', { name: /Seller Dashboard/i })).toBeVisible();
    await adminProbe;
    await expect(page.getByRole('button', { name: /Admin Dashboard/i })).toBeHidden();
    await assertNoHorizontalOverflow(page, 'Seller Profile');

    monitors.assertClean('seller tab3 and profile');
  });

  test('Buyer My Bids loads cleanly and Profile hides Admin Dashboard', async ({ page }) => {
    test.skip(!TEST_PASSWORD, 'Set MOBID_TEST_PASSWORD to run buyer checks.');
    const monitors = attachMonitors(page, true);

    await loginAs(page, BUYER_EMAIL, TEST_PASSWORD);
    const bidsLoad = page
      .waitForResponse((r) => /\/api\//.test(r.url()), { timeout: 10000 })
      .catch(() => null);
    await page.locator('ion-tab-button').filter({ hasText: 'My Bids' }).click();
    await bidsLoad;
    await assertNoHorizontalOverflow(page, 'Buyer My Bids');
    await assertLoadedImages(page, 'ion-content img', 'Buyer My Bids', 0);

    const adminProbe = page
      .waitForResponse((r) => /\/api\/admin\/me(?:\?|$)/.test(r.url()), { timeout: 10000 })
      .catch(() => null);
    await page.locator('ion-tab-button').filter({ hasText: 'Profile' }).click();
    await expect(page.getByRole('button', { name: /Seller Dashboard/i })).toBeVisible();
    await adminProbe;
    await expect(page.getByRole('button', { name: /Admin Dashboard/i })).toBeHidden();
    await assertNoHorizontalOverflow(page, 'Buyer Profile');

    monitors.assertClean('buyer my-bids and profile');
  });

  test('Admin Profile link opens /admin with loaded images and clean Overview', async ({ page }) => {
    test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'Set MOBID_ADMIN_EMAIL and MOBID_ADMIN_PASSWORD to run admin checks.');
    const monitors = attachMonitors(page, false);

    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.locator('ion-tab-button').filter({ hasText: 'Profile' }).click();
    const adminBtn = page.getByRole('button', { name: /Admin Dashboard/i });
    await expect(adminBtn).toBeVisible();
    await adminBtn.click();

    await expect(page).toHaveURL(/\/admin/);
    await expect(page.getByRole('banner').filter({ hasText: 'Admin Ops' })).toBeVisible();
    await assertLoadedImages(page, 'app-admin-dashboard ion-content img', 'Admin Verify tab', 1);
    await assertNoHorizontalOverflow(page, 'Admin Verify tab');

    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Gross Volume')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Admin Overview tab');

    monitors.assertClean('admin profile and dashboard');
  });
});