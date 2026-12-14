import { expect, test, type Page } from '@playwright/test';

const API_ORIGIN = 'http://localhost:5000';

function makeFakeJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const body = encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...payload,
  });
  return `${header}.${body}.isolated-signature`;
}

async function seedSession(page: Page, user: { id: string; email: string; role: string }) {
  const token = makeFakeJwt(user);
  await page.addInitScript(
    ({ jwt, profile }) => {
      sessionStorage.setItem('bidmob_token', jwt);
      sessionStorage.setItem('bidmob_user', JSON.stringify(profile));
    },
    { jwt: token, profile: user },
  );
}

test.describe('Admin-verified upcoming auctions (isolated)', () => {
  test('admin proposes fair price, seller approves to upcoming, and buyer subscribes to Notify Me', async ({
    page,
    baseURL,
  }) => {
    const appOrigin = baseURL ? new URL(baseURL).origin : null;
    const productId = '11111111-1111-4111-8111-111111111111';
    const auctionId = '22222222-2222-4222-8222-222222222222';
    const sellerId = '33333333-3333-4333-8333-333333333333';
    const adminId = '44444444-4444-4444-8444-444444444444';
    const buyerId = '55555555-5555-4555-8555-555555555555';

    const futureStartIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const futureEndIso = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
    const futureLocal = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const localDateTimeInput = `${futureLocal.getFullYear()}-${pad(futureLocal.getMonth() + 1)}-${pad(futureLocal.getDate())}T${pad(futureLocal.getHours())}:${pad(futureLocal.getMinutes())}`;
    // Stateful mock database shared across Admin -> Seller -> Buyer steps
    // Stateful mock database shared across Admin -> Seller -> Buyer steps
    const state = {
      currentUser: {
        id: adminId,
        name: 'Admin User',
        email: 'admin@bidmob.test',
        role: 'admin',
      },
      productStatus: 'pending_review' as
        | 'pending_review'
        | 'price_approval_pending'
        | 'published',
      expectedPrice: '1200.00',
      fairPrice: null as string | null,
      scheduledStartAt: null as string | null,
      adminNote: null as string | null,
      auctionCreated: false,
      watchSaved: false,
    };

    const unexpectedUrls: string[] = [];

    // Fail closed on WebSockets
    await page.routeWebSocket('**/*', (ws) => {
      ws.close({ code: 1008, reason: 'Isolated test blocks live sockets' });
    });

    // Deterministic network router
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.protocol === 'data:' || url.protocol === 'blob:') {
        return route.continue();
      }

      // Allow Angular preview assets from Playwright's dynamic baseURL
      if (appOrigin && url.origin === appOrigin) {
        return route.continue();
      }

      // These integrations are intentionally unavailable in isolated runs.
      if (url.hostname === 'checkout.razorpay.com') {
        return route.abort('blockedbyclient');
      }

      // Block any external third-party network calls
      if (url.origin !== API_ORIGIN) {
        unexpectedUrls.push(request.url());
        return route.abort('blockedbyclient');
      }

      const path = url.pathname;
      const method = request.method();

      // Socket.IO polling is expected to be blocked just like WebSocket traffic.
      if (path.startsWith('/socket.io/')) {
        return route.abort('blockedbyclient');
      }

      // Session restoration endpoint used by AuthService.restoreSession()
      if (path === '/api/auth/me' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, user: state.currentUser }),
        });
      }

      // Background notification & category endpoints
      if (path === '/api/notifications' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: [], unreadCount: 0 }),
        });
      }
      if (path === '/api/notifications/unread-count' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, count: 0 }),
        });
      }
      if (path === '/api/categories' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: [{ id: 'cat-1', name: 'Collectibles' }],
          }),
        });
      }

      // --- ADMIN ROUTES ---
      if (path === '/api/admin/overview' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              totalUsers: 12,
              liveAuctions: 1,
              endedAuctions: 2,
              totalOrders: 2,
              paidOrders: 2,
              totalRevenue: 4500,
            },
          }),
        });
      }

      if (path === '/api/admin/pending-products' && method === 'GET') {
        const pending =
          state.productStatus === 'published'
            ? []
            : [
                {
                  id: productId,
                  title: 'Vintage Brass Compass',
                  description: 'Engraved maritime pocket compass in working order.',
                  condition: 'Used - Good',
                  status: state.productStatus,
                  expected_price: state.expectedPrice,
                  fair_price: state.fairPrice,
                  duration_hours: 24,
                  scheduled_start_at: state.scheduledStartAt,
                  admin_note: state.adminNote,
                  created_at: new Date().toISOString(),
                  category: 'Collectibles',
                  seller_name: 'Arun Seller',
                  seller_email: 'seller@bidmob.test',
                  image_url: null,
                },
              ];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: pending }),
        });
      }

      if (path === '/api/admin/auctions' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: [] }),
        });
      }

      if (path === '/api/admin/orders' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: [] }),
        });
      }

      if (path === `/api/admin/products/${productId}/propose-price` && method === 'POST') {
        const body = request.postDataJSON() as {
          fairPrice: number;
          startAt: string;
          adminNote?: string;
        };
        state.productStatus = 'price_approval_pending';
        state.fairPrice = Number(body.fairPrice).toFixed(2);
        state.scheduledStartAt = body.startAt || futureStartIso;
        state.adminNote = body.adminNote || null;

        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            message: 'Fair price and start time sent to seller for approval.',
          }),
        });
      }

      // --- SELLER ROUTES ---
      if (path === '/api/seller/dashboard' && method === 'GET') {
        const isPending = state.productStatus !== 'published';
        const listing = {
          auction_id: state.auctionCreated ? auctionId : null,
          product_id: productId,
          title: 'Vintage Brass Compass',
          description: 'Engraved maritime pocket compass in working order.',
          condition: 'Used - Good',
          product_status: state.productStatus,
          expected_price: state.expectedPrice,
          fair_price: state.fairPrice,
          duration_hours: 24,
          scheduled_start_at: state.scheduledStartAt,
          admin_note: state.adminNote,
          auction_status: state.auctionCreated ? 'scheduled' : null,
          starting_price: state.auctionCreated ? state.fairPrice : null,
          current_bid: null,
          start_at: state.auctionCreated ? state.scheduledStartAt : null,
          end_at: state.auctionCreated ? futureEndIso : null,
          bid_count: 0,
          image_url: null,
          winning_amount: null,
          winner_id: null,
        };

        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            stats: {
              totalListings: 1,
              activeAuctions: 0,
              scheduledAuctions: state.auctionCreated ? 1 : 0,
              pendingReview: isPending ? 1 : 0,
              endedAuctions: 0,
              totalBids: 0,
            },
            data: [listing],
          }),
        });
      }

      if (path === `/api/products/${productId}/approve-price` && method === 'POST') {
        state.productStatus = 'published';
        state.auctionCreated = true;

        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            message: 'Fair price approved! Your auction is now scheduled under Upcoming Auctions.',
            auctionId,
          }),
        });
      }

      // --- BUYER / MARKETPLACE ROUTES ---
      if (path === '/api/auctions' && method === 'GET') {
        const statusParam = url.searchParams.get('status') ?? 'live';
        const rows =
          statusParam === 'upcoming' && state.auctionCreated
            ? [
                {
                  id: auctionId,
                  title: 'Vintage Brass Compass',
                  category: 'Collectibles',
                  starting_price: state.fairPrice ?? '950.00',
                  current_bid: null,
                  image_url: null,
                  bid_count: 0,
                  start_at: state.scheduledStartAt ?? futureStartIso,
                  end_at: futureEndIso,
                  status: 'scheduled',
                },
              ]
            : [];

        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: rows,
            pagination: {
              total: rows.length,
              page: 1,
              totalPages: 1,
            },
          }),
        });
      }

      if (path === `/api/auctions/${auctionId}` && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              id: auctionId,
              product_id: productId,
              seller_id: sellerId,
              seller_name: 'Arun Seller',
              title: 'Vintage Brass Compass',
              description: 'Engraved maritime pocket compass in working order.',
              condition: 'Used - Good',
              category: 'Collectibles',
              starting_price: state.fairPrice ?? '950.00',
              current_bid: null,
              min_increment: '50.00',
              start_at: state.scheduledStartAt ?? futureStartIso,
              end_at: futureEndIso,
              status: 'scheduled',
              bid_count: 0,
              image_url: null,
              has_winner: false,
              winning_amount: null,
            },
          }),
        });
      }

      if (path === `/api/auctions/${auctionId}/bids` && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: [] }),
        });
      }

      if (path === `/api/auctions/${auctionId}/bid-rule` && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            auctionId,
            minimumBid: state.fairPrice ?? '950.00',
            minimumIncrement: '50.00',
            policyVersion: 1,
          }),
        });
      }

      if (path === `/api/watchlist/${auctionId}/status` && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, saved: state.watchSaved }),
        });
      }

      if (path === `/api/watchlist/${auctionId}` && method === 'POST') {
        state.watchSaved = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, saved: true }),
        });
      }

      // Fail closed on any unexpected API call
      unexpectedUrls.push(`${method} ${request.url()}`);
      return route.abort('blockedbyclient');
    });

    // =========================================================================
    // STEP 1: ADMIN VERIFIES PRODUCT & PROPOSES FAIR STARTING PRICE
    // =========================================================================
    await seedSession(page, {
      id: adminId,
      email: 'admin@bidmob.test',
      role: 'admin',
    });

    await page.goto('/admin');
    await expect(page.getByText('Vintage Brass Compass')).toBeVisible();
    await expect(page.getByText(/Seller Expected Price:.*1200\.00/)).toBeVisible();

    await page.getByLabel(/Fair Starting Price/).fill('950');
    await page.getByLabel('Scheduled Start Time').fill(localDateTimeInput);
    await page
      .getByLabel('Note to Seller (optional)')
      .fill('Verified brass casing; competitive opening bid set.');

    await page.getByRole('button', { name: 'Send Fair Price to Seller' }).click();
    await expect(
      page.getByText(/Sent fair price .*950\.00 to Arun Seller for approval\./),
    ).toBeVisible();
    expect(state.productStatus).toBe('price_approval_pending');

    // =========================================================================
    // STEP 2: SELLER APPROVES FAIR PRICE -> AUCTION MOVES TO UPCOMING
    // =========================================================================
    state.currentUser = {
      id: sellerId,
      name: 'Arun Seller',
      email: 'seller@bidmob.test',
      role: 'seller',
    };
    await seedSession(page, state.currentUser);

    // Auto-accept window.confirm() when approving the proposed fair price
    page.once('dialog', (dialog) => dialog.accept());

    await page.goto('/seller-dashboard');
    await page.getByRole('button', { name: /Review \(1\)/i }).click();

    await expect(page.getByText('Vintage Brass Compass')).toBeVisible();
    await expect(page.getByText('Approve Fair Price')).toBeVisible();
    await expect(page.getByText(/950\.00/)).toBeVisible();

    await page.getByRole('button', { name: 'Approve & Set to Upcoming' }).click();
    await expect(
      page.getByText('Fair price approved! Your auction is now scheduled under Upcoming Auctions.'),
    ).toBeVisible();
    expect(state.auctionCreated).toBe(true);

    // =========================================================================
    // STEP 3: BUYER BROWSES UPCOMING AUCTIONS & SUBSCRIBES TO NOTIFY ME
    // =========================================================================
    state.currentUser = {
      id: buyerId,
      name: 'Priya Buyer',
      email: 'buyer@bidmob.test',
      role: 'buyer',
    };
    await seedSession(page, state.currentUser);

    await page.goto('/tabs/tab1');
    await page.getByRole('button', { name: /Upcoming Auctions/i }).click();

    await expect(page.getByText(/UPCOMING/)).toBeVisible();
    await expect(page.getByText('Vintage Brass Compass')).toBeVisible();
    await expect(page.getByText('Starting Price')).toBeVisible();
    await expect(page.getByText(/950/).first()).toBeVisible();

    await page.getByText('Vintage Brass Compass').click();
    await expect(page).toHaveURL(new RegExp(`/tabs/tab1/auction/${auctionId}$`));

    await expect(page.getByText(/Verified & scheduled\. Tap the Watch button above/i)).toBeVisible();

    const notifyBtn = page.getByRole('button', { name: /Notify Me When Live/i });
    await expect(notifyBtn).toBeVisible();
    await notifyBtn.click();

    await expect(page.getByRole('button', { name: /Live Alert Set/i })).toBeVisible();
    await expect(
      page.getByText('Alert set! You will be notified 15 minutes before and when this auction goes live.'),
    ).toBeVisible();
    expect(state.watchSaved).toBe(true);

    // Confirm zero unmocked external or backend traffic leaked
    expect(unexpectedUrls).toEqual([]);
  });
});
