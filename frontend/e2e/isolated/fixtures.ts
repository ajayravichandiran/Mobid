import { expect, test as base } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

export const ids = {
  auction: '00000000-0000-4000-8000-000000000001',
  buyer: '00000000-0000-4000-8000-000000000002',
  seller: '00000000-0000-4000-8000-000000000003',
  order: '00000000-0000-4000-8000-000000000004',
};
type Role = 'buyer' | 'seller';
type State = {
  role: Role;
  saved: boolean;
  bidCount: number;
  orderStatus: 'paid' | 'shipped' | 'delivered';
  reviewed: boolean;
  emptyAuctions: boolean;
  emptyOrders: boolean;
  historyMode: 'normal' | 'empty' | 'error' | 'loading';
  failOrders: boolean;
  blocked: string[];
  violations: string[];
};
const now = () => new Date().toISOString();
const users = {
  buyer: { id: ids.buyer, name: 'Synthetic Buyer', email: 'buyer@example.invalid', role: 'user' },
  seller: { id: ids.seller, name: 'Synthetic Seller', email: 'seller@example.invalid', role: 'user' },
};
function order(state: State) {
  return {
    id: ids.order,
    auction_id: ids.auction,
    buyer_id: ids.buyer,
    seller_id: ids.seller,
    product_title: 'Synthetic Camera',
    winning_amount: '100.00',
    status: state.orderStatus,
    buyer_name: users.buyer.name,
    seller_name: users.seller.name,
    auction_ended_at: now(),
    created_at: now(),
    updated_at: now(),
    carrier: state.orderStatus === 'paid' ? null : 'Synthetic Courier',
    tracking_number: state.orderStatus === 'paid' ? null : 'TEST123',
    shipped_at: state.orderStatus === 'paid' ? null : now(),
    delivered_at: state.orderStatus === 'delivered' ? now() : null,
    review_id: state.reviewed ? 'synthetic-review' : null,
    seller_review_rating: state.reviewed ? 5 : null,
    seller_review_comment: state.reviewed ? 'Synthetic review' : null,
    seller_reviewed_at: state.reviewed ? now() : null,
    shipping_full_name: users.buyer.name,
    shipping_phone: '9876543210',
    shipping_address_line1: '123 Synthetic Street',
    shipping_address_line2: '',
    shipping_city: 'Coimbatore',
    shipping_state: 'Tamil Nadu',
    shipping_postal_code: '641001',
    shipping_country: 'India',
  };
}
function auction(state: State) {
  return {
    id: ids.auction,
    title: 'Synthetic Camera',
    description: 'A synthetic auction item for isolated browser tests.',
    category: 'Synthetic',
    condition: 'New',
    starting_price: '100.00',
    current_bid: state.bidCount ? '100.00' : null,
    min_increment: '10.00',
    image_url: null,
    bid_count: state.bidCount,
    start_at: new Date(Date.now() - 60_000).toISOString(),
    end_at: new Date(Date.now() + 3_600_000).toISOString(),
    status: 'live',
    winning_amount: null,
    has_winner: false,
    closed_at: null,
  };
}
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'access-control-allow-headers': '*',
};
async function json(route: Route, data: unknown, status = 200) {
  await route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
}

async function mockApi(route: Route, state: State): Promise<boolean> {
  const request = route.request();
  const url = new URL(request.url());
  const p = url.pathname,
    method = request.method();
  if (url.hostname !== 'localhost' || url.port !== '5000') return false;
  if (p.startsWith('/socket.io/')) {
    state.blocked.push('socket.io polling');
    await route.abort('blockedbyclient');
    return true;
  }
  if (method === 'OPTIONS' && p.startsWith('/api/')) {
    await route.fulfill({ status: 204, headers });
    return true;
  }
  if (p === '/api/auth/register' && method === 'POST') {
    await json(route, { success: true }, 201);
    return true;
  }
  if (p === '/api/auth/login' && method === 'POST') {
    const input = request.postDataJSON() as { email: string; password: string };
    const role = input.email === users.seller.email ? 'seller' : input.email === users.buyer.email ? 'buyer' : null;
    if (!role || input.password !== 'synthetic-password')
      await json(route, { message: 'Invalid email or password.' }, 401);
    else {
      state.role = role;
      await json(route, { success: true, token: `synthetic-${role}`, user: users[role] });
    }
    return true;
  }
  if (p === '/api/auth/me' && method === 'GET') {
    await json(route, { success: true, user: users[state.role] });
    return true;
  }
  if (p === '/api/notifications' && method === 'GET') {
    await json(route, { success: true, data: [], unreadCount: 0 });
    return true;
  }
  if (p === '/api/categories' && method === 'GET') {
    await json(route, { success: true, data: [{ id: 'synthetic', name: 'Synthetic' }] });
    return true;
  }
  if (p === '/api/auctions' && method === 'GET') {
    const data = state.emptyAuctions ? [] : [auction(state)];
    await json(route, {
      success: true,
      count: data.length,
      data,
      pagination: { page: 1, limit: 50, total: data.length, totalPages: data.length ? 1 : 0 },
    });
    return true;
  }
  if (p === `/api/auctions/${ids.auction}` && method === 'GET') {
    await json(route, { success: true, data: auction(state) });
    return true;
  }
  if (p === `/api/auctions/${ids.auction}/bids` && method === 'GET') {
    await json(route, {
      success: true,
      data: state.bidCount ? [{ id: 'synthetic-bid', amount: '100.00', created_at: now() }] : [],
    });
    return true;
  }
  if (p === `/api/auctions/${ids.auction}/bids` && method === 'POST') {
    state.bidCount++;
    await json(route, { success: true }, 201);
    return true;
  }
  if (p === `/api/auctions/${ids.auction}/bid-rule` && method === 'GET') {
    await json(route, {
      success: true,
      auctionId: ids.auction,
      minimumBid: state.bidCount ? '110.00' : '100.00',
      minimumIncrement: '10.00',
      policyVersion: 1,
    });
    return true;
  }
  if (p === `/api/watchlist/${ids.auction}/status` && method === 'GET') {
    await json(route, { success: true, saved: state.saved });
    return true;
  }
  if (p === `/api/watchlist/${ids.auction}` && ['POST', 'DELETE'].includes(method)) {
    state.saved = method === 'POST';
    await json(route, { success: true, saved: state.saved });
    return true;
  }
  if (p === '/api/watchlist/me' && method === 'GET') {
    await json(route, {
      success: true,
      data: state.saved
        ? [
            {
              auction_id: ids.auction,
              product_title: 'Synthetic Camera',
              status: 'live',
              end_at: auction(state).end_at,
              saved_at: now(),
              is_live: true,
            },
          ]
        : [],
    });
    return true;
  }
  if (['/api/orders/me/purchases', '/api/orders/me/sales'].includes(p) && method === 'GET') {
    if (state.failOrders) await json(route, { message: 'Synthetic error' }, 503);
    else await json(route, { success: true, data: state.emptyOrders ? [] : [order(state)] });
    return true;
  }
  if (p === `/api/orders/${ids.order}` && method === 'GET') {
    await json(route, { success: true, data: order(state) });
    return true;
  }
  if (p === `/api/orders/${ids.order}/history` && method === 'GET') {
    if (state.historyMode === 'loading') await new Promise((resolve) => setTimeout(resolve, 1200));
    if (state.historyMode === 'error') await json(route, { message: 'Synthetic error' }, 503);
    else
      await json(route, {
        success: true,
        data: state.historyMode === 'empty' ? [] : [{ event_type: 'created', actor_id: null, occurred_at: now() }],
      });
    return true;
  }
  if (p === `/api/orders/${ids.order}/ship` && method === 'POST' && state.role === 'seller') {
    state.orderStatus = 'shipped';
    await json(route, { success: true, orderStatus: 'shipped' });
    return true;
  }
  if (p === `/api/orders/${ids.order}/confirm-delivery` && method === 'POST' && state.role === 'buyer') {
    state.orderStatus = 'delivered';
    await json(route, { success: true, orderStatus: 'delivered' });
    return true;
  }
  if (p === `/api/orders/${ids.order}/review` && method === 'POST' && state.role === 'buyer') {
    state.reviewed = true;
    await json(route, { success: true });
    return true;
  }
  if (p === `/api/orders/sellers/${ids.seller}/reputation` && method === 'GET') {
    await json(route, {
      success: true,
      data: { seller_id: ids.seller, total_reviews: 0, average_rating: 0, five_star_reviews: 0, recent_reviews: [] },
    });
    return true;
  }
  if (p === `/api/sellers/${ids.seller}` && method === 'GET') {
    await json(route, {
      success: true,
      data: {
        seller: { ...users.seller, member_since: now(), total_reviews: 0, average_rating: 0, five_star_reviews: 0 },
        active_listings: [
          { auction_id: ids.auction, product_title: 'Synthetic Camera', end_at: auction(state).end_at },
        ],
        recent_reviews: [],
      },
    });
    return true;
  }
  return false;
}

export const test = base.extend<{ mock: State }>({
  mock: async ({ context }, use) => {
    const state: State = {
      role: 'buyer',
      saved: false,
      bidCount: 0,
      orderStatus: 'paid',
      reviewed: false,
      emptyAuctions: false,
      emptyOrders: false,
      historyMode: 'normal',
      failOrders: false,
      blocked: [],
      violations: [],
    };
    await context.routeWebSocket(/.*/, async (socket) => {
      const url = socket.url();
      const target = new URL(url);
      state.blocked.push(`websocket:${url}`);
      if (
        !(target.hostname === 'localhost' && target.port === '5000' && target.pathname.startsWith('/socket.io/')) &&
        !target.pathname.includes('/__guard_probe')
      )
        state.violations.push(`unexpected websocket: ${target.origin}${target.pathname}`);
      await socket.close({ code: 1008, reason: 'isolated test network' });
    });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === 'http://127.0.0.1:43173') {
        await route.continue();
        return;
      }
      if (url.pathname.includes('/__guard_probe')) {
        state.blocked.push(`http:${url.href}`);
        await route.abort('blockedbyclient');
        return;
      }
      if (url.hostname === 'checkout.razorpay.com') {
        state.blocked.push('razorpay checkout');
        await route.abort('blockedbyclient');
        return;
      }
      if (await mockApi(route, state)) return;
      state.violations.push(`unexpected ${route.request().method()} ${url.origin}${url.pathname}`);
      await route.abort('blockedbyclient');
    });
    await use(state);
    expect(state.violations, 'Unexpected network requests were blocked').toEqual([]);
  },
  page: async ({ context, mock }, use) => {
    const page = await context.newPage();
    // Isolation probes run for every test before any application navigation.
    await page.goto('http://127.0.0.1:43173/__bidmob_isolated_ready');
    await page.evaluate(async () => {
      await Promise.all([
        fetch('http://localhost:5000/__guard_probe').catch(() => undefined),
        fetch('https://checkout.razorpay.com/__guard_probe').catch(() => undefined),
        fetch('https://example.invalid/__guard_probe').catch(() => undefined),
      ]);
      await Promise.all(
        ['ws://localhost:5000/__guard_probe', 'wss://example.invalid/__guard_probe'].map(
          (url) =>
            new Promise<void>((resolve) => {
              const ws = new WebSocket(url);
              ws.onclose = () => resolve();
              ws.onerror = () => resolve();
              setTimeout(resolve, 2000);
            }),
        ),
      );
    });
    expect(mock.blocked.some((item) => item.includes('http://localhost:5000/__guard_probe'))).toBe(true);
    expect(mock.blocked.some((item) => item.includes('https://checkout.razorpay.com/__guard_probe'))).toBe(true);
    expect(mock.blocked.some((item) => item.includes('https://example.invalid/__guard_probe'))).toBe(true);
    expect(mock.blocked.some((item) => item.includes('websocket:ws://localhost:5000/__guard_probe'))).toBe(true);
    expect(mock.blocked.some((item) => item.includes('websocket:wss://example.invalid/__guard_probe'))).toBe(true);
    await use(page);
    await page.close();
  },
});

export { expect };
export async function login(page: Page, role: Role): Promise<void> {
  await page.goto('/auth');
  await page.locator('#email').fill(users[role].email);
  await page.locator('#password').fill('synthetic-password');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page.getByText(users[role].name, { exact: true }).first()).toBeVisible();
}
