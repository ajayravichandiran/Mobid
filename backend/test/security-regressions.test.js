import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import jwt from 'jsonwebtoken';

// This suite is mock-only. Refuse every attempt to open a PostgreSQL connection.
process.env.PGDATABASE = 'bidmob_mock_only';
process.env.PGHOST = '127.0.0.1';
process.env.JWT_SECRET = 'synthetic-jwt-secret-for-tests-only';
process.env.RAZORPAY_MODE = 'test';
process.env.RAZORPAY_KEY_ID = 'rzp_test_synthetic';
process.env.RAZORPAY_WEBHOOK_SECRET = 'synthetic-webhook-secret';
const { default: pg } = await import('pg');
pg.Client.prototype.connect = function () { throw new Error('PostgreSQL connections forbidden in mock tests'); };
const { default: pool } = await import('../src/db.js');
pool.query = async () => { throw new Error('Unexpected query'); };
pool.connect = async () => { throw new Error('Unexpected connection'); };
const { requireAuth } = await import('../src/middleware/auth.js');
const { default: auth } = await import('../src/routes/auth.routes.js');
const { default: watchlist } = await import('../src/routes/watchlist.routes.js');
const { default: bids } = await import('../src/routes/bid.routes.js');
const { default: orders } = await import('../src/routes/order.routes.js');
const { handleRazorpayWebhook } = await import('../src/routes/razorpay-webhook.js');

const user = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
function res() { return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; } }; }
function route(router, path, method) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  return layer.route.stack.at(-1).handle;
}

test('authentication rejects missing and invalid tokens without a database query', async () => {
  for (const authorization of ['', 'Bearer invalid']) {
    const response = res();
    await requireAuth({ headers: { authorization } }, response, () => assert.fail('must not authenticate'));
    assert.equal(response.statusCode, 401);
  }
});

test('authentication accepts a synthetic signed token for an existing user', async () => {
  pool.query = async (_sql, values) => { assert.deepEqual(values, [user]); return { rows: [{ id: user }] }; };
  const token = jwt.sign({}, process.env.JWT_SECRET, { algorithm: 'HS256', issuer: 'bidmob', subject: user, expiresIn: '1h' });
  const req = { headers: { authorization: `Bearer ${token}` } };
  let next = false;
  await requireAuth(req, res(), () => { next = true; });
  assert.equal(next, true);
  assert.equal(req.userId, user);
});

test('registration rejects invalid form inputs before database access', async () => {
  const response = res();
  await route(auth, '/register', 'post')({ body: { name: 'x', email: 'bad', password: 'short' } }, response);
  assert.equal(response.statusCode, 400);
});

test('watchlist saves live auction for the authenticated user', async () => {
  pool.query = async (sql, values) => {
    assert.match(sql, /a\.status IN \('scheduled', 'live'\)/);
    assert.deepEqual(values, [user, id]);
    return { rows: [{ auction_id: id }] };
  };
  const response = res();
  await route(watchlist, '/:auctionId', 'post')({ params: { auctionId: id }, userId: user }, response);
  assert.equal(response.statusCode, 201);
  assert.equal(response.body.saved, true);
});

test('bid validation rejects invalid request IDs before opening a transaction', async () => {
  const response = res();
  await route(bids, '/:id/bids', 'post')({ params: { id }, body: { requestId: 'invalid', amount: 1 } }, response);
  assert.equal(response.statusCode, 400);
});

test('a repeated bid request returns the original bid without another insert', async () => {
  let inserts = 0;
  pool.connect = async () => ({ release() {}, async query(sql) {
    if (/FOR UPDATE OF a/.test(sql)) return { rows: [{ seller_id: id }] };
    if (/FROM bids\s+WHERE bidder_id/.test(sql)) return { rows: [{ id: 'synthetic-bid', auction_id: id, bidder_id: user, amount: '10.00' }] };
    if (/INSERT INTO bids/.test(sql)) inserts++;
    return { rows: [] };
  } });
  const response = res();
  await route(bids, '/:id/bids', 'post')({ params: { id }, userId: user, body: { requestId: user, amount: '10.00' } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.alreadyProcessed, true);
  assert.equal(inserts, 0);
});

test('order history scopes access to buyer or seller', async () => {
  pool.query = async (sql, values) => {
    assert.match(sql, /buyer_id = \$2 OR seller_id = \$2/);
    assert.deepEqual(values, [id, user]);
    return { rows: [] };
  };
  const response = res();
  await route(orders, '/:id/history', 'get')({ params: { id }, userId: user }, response);
  assert.equal(response.statusCode, 404);
});

test('shipment and delivery deny an unrelated user', async () => {
  const queries = [];
  pool.connect = async () => ({ async query(sql, values) { queries.push([sql, values]); return { rows: [] }; }, release() {} });
  for (const [path, body, owner] of [['/:id/ship', { carrier: 'Courier', trackingNumber: 'TEST123' }, 'seller_id'], ['/:id/confirm-delivery', {}, 'buyer_id']]) {
    const response = res();
    await route(orders, path, 'post')({ params: { id }, body, userId: user }, response);
    assert.equal(response.statusCode, 404);
    assert.ok(queries.some(([sql, values]) => sql.includes(owner + ' = $2') && values?.[1] === user));
  }
});

test('repeated shipping and delivery do not write new fulfillment events', async () => {
  for (const scenario of ['ship', 'delivery']) {
    let writes = 0;
    pool.connect = async () => ({ release() {}, async query(sql) {
      if (/FROM orders/.test(sql)) return { rows: [{ id, status: scenario === 'ship' ? 'shipped' : 'delivered' }] };
      if (/FROM order_shipments/.test(sql)) return { rows: [{ carrier: 'Courier', tracking_number: 'TEST123' }] };
      if (/INSERT |UPDATE /.test(sql)) writes++;
      return { rows: [] };
    } });
    const response = res();
    const path = scenario === 'ship' ? '/:id/ship' : '/:id/confirm-delivery';
    await route(orders, path, 'post')({ params: { id }, userId: user, body: { carrier: 'Courier', trackingNumber: 'TEST123' } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(scenario === 'ship' ? response.body.alreadyProcessed : response.body.alreadyConfirmed, true);
    assert.equal(writes, 0);
  }
});

test('review rejects invalid rating without a database write', async () => {
  const response = res();
  await route(orders, '/:id/review', 'post')({ params: { id }, userId: user, body: { rating: 9, comment: '' } }, response);
  assert.equal(response.statusCode, 400);
});

test('failed backend initialization does not start the reminder worker', () => {
  const script = `
    import pg from 'pg';
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'synthetic-jwt-secret-for-tests-only';
    process.env.PGDATABASE = 'bidmob_mock_only';
    pg.Client.prototype.connect = () => { throw new Error('Connection forbidden'); };
    pg.Pool.prototype.query = async sql => { console.log(sql === 'SELECT 1' ? 'STARTUP_CHECK' : 'UNEXPECTED_WORKER'); throw new Error('synthetic failure'); };
    await import('./src/server.js');
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 1);
  assert.match(child.stdout, /STARTUP_CHECK/);
  assert.doesNotMatch(child.stdout, /UNEXPECTED_WORKER/);
});

test('production placeholder secrets fail startup before database access', () => {
  const script = `
    import pg from 'pg';
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGINS = 'https://mobid.example';
    process.env.JWT_SECRET = 'replace_with_a_long_random_secret';
    process.env.PGDATABASE = 'bidmob_mock_only';
    pg.Pool.prototype.query = async () => { console.log('DATABASE_PING'); return { rows: [] }; };
    await import('./src/server.js');
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /non-placeholder JWT_SECRET/);
  assert.doesNotMatch(child.stdout, /DATABASE_PING/);
});

test('webhook rejects invalid signatures and unknown synthetic gateway orders', async () => {
  const body = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p', order_id: 'o', status: 'captured', currency: 'INR', amount: 100 } } } }));
  let calls = 0;
  pool.connect = async () => { calls++; return { query: async () => ({ rows: [] }), release() {} }; };
  const validSignature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
  for (const signature of [undefined, 'invalid', '0'.repeat(64), validSignature]) {
    const response = res();
    await handleRazorpayWebhook({ body, get: name => name === 'x-razorpay-signature' ? signature : 'synthetic-event' }, response);
    const valid = signature === validSignature;
    assert.equal(response.statusCode, valid ? 409 : 401);
    assert.equal(calls, valid ? 1 : 0);
  }

  const nonRawResponse = res();
  await handleRazorpayWebhook({
    body: body.toString('utf8'),
    get: name => name === 'x-razorpay-signature' ? validSignature : 'synthetic-event'
  }, nonRawResponse);
  assert.equal(nonRawResponse.statusCode, 401);
  assert.equal(calls, 1);
});

test('webhook handles duplicate events and replays without regressing fulfillment', async () => {
  const body = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p1', order_id: 'g1', status: 'captured', currency: 'INR', amount: 100 } } } }));
  const signature = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
  for (const scenario of ['duplicate', 'paid', 'shipped', 'delivered', 'mismatch', 'capture']) {
    let updates = 0;
    pool.connect = async () => ({ release() {}, async query(sql) {
      if (/SELECT id, order_id\s+FROM payment_attempts/.test(sql)) return { rows: [{ id: 'a1', order_id: 'o1' }] };
      if (/FROM orders\s+WHERE id/.test(sql)) return { rows: [{ id: 'o1', status: ['paid', 'shipped', 'delivered'].includes(scenario) ? scenario : 'awaiting_payment', winning_amount: '1.00' }] };
      if (/FROM payment_attempts\s+WHERE id/.test(sql)) return { rows: [{ id: 'a1', order_id: scenario === 'mismatch' ? 'other' : 'o1', status: ['paid', 'shipped', 'delivered'].includes(scenario) ? 'succeeded' : 'pending', amount: '1.00', currency: 'INR', provider: 'razorpay', provider_order_id: 'g1', provider_payment_id: ['paid', 'shipped', 'delivered'].includes(scenario) ? 'p1' : null }] };
      if (/INSERT INTO payment_webhook_events/.test(sql)) return { rows: scenario === 'duplicate' ? [] : [{ event_id: 'synthetic' }] };
      if (/UPDATE /.test(sql)) updates++;
      return { rows: [] };
    } });
    const response = res();
    await handleRazorpayWebhook({ body, get: name => name === 'x-razorpay-signature' ? signature : 'synthetic-event' }, response);
    if (scenario === 'mismatch') assert.equal(response.statusCode, 503);
    else if (scenario === 'duplicate') assert.equal(response.body.duplicate, true);
    else if (scenario === 'capture') assert.equal(response.body.paymentConfirmed, true);
    else assert.equal(response.body.alreadyPaid, true);
    assert.equal(updates, scenario === 'capture' ? 2 : 0);
  }
});

after(async () => { await pool.end(); });
