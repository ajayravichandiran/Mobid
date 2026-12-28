import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import pg from 'pg';

// Fail closed: only the dedicated test PostgreSQL listener can be reached.
const config = Object.freeze({ host: '127.0.0.1', port: 59487, user: 'bidmob_test_runner', database: 'bidmob_test', connectionTimeoutMillis: 3000 });
const expectedDirectory = path.resolve(
  process.env.CI === 'true' && process.env.QA_POSTGRES_DATA_DIR
    ? process.env.QA_POSTGRES_DATA_DIR
    : path.resolve(import.meta.dirname, '../../qa-postgres/data'),
).toLowerCase();
const expectedServerPort =
  process.env.CI === 'true' && process.env.QA_POSTGRES_SERVER_PORT
    ? process.env.QA_POSTGRES_SERVER_PORT
    : String(config.port);
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = args[0];
  const host = typeof options === 'object' && options !== null ? options.host : args[1];
  const port = typeof options === 'object' && options !== null ? options.port : options;
  if (host !== config.host || Number(port) !== config.port) {
    throw new Error('Network denied: only the isolated test PostgreSQL endpoint is allowed');
  }
  return originalConnect.apply(this, args);
};
const schema = `phase2_${randomUUID().replaceAll('-', '')}`;
const clients = new Set();
async function verifiedConnection(useSchema = true) {
  if (config.database !== 'bidmob_test' || config.host !== '127.0.0.1' || config.port !== 59487 || config.user !== 'bidmob_test_runner') throw new Error('Unsafe database configuration');
  const client = new pg.Client(config);
  await client.connect();
  try {
    const row = (await client.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('port') AS port, current_user AS username")).rows[0];
    if (row.db !== 'bidmob_test' || row.username !== config.user || row.port !== expectedServerPort || path.resolve(row.dir).toLowerCase() !== expectedDirectory) throw new Error('Unrecognized database cluster');
    if (useSchema) await client.query(`SET search_path TO "${schema}"`);
    clients.add(client);
    client.release = () => { clients.delete(client); void client.end(); };
    return client;
  } catch (error) { await client.end(); throw error; }
}
const db = await verifiedConnection(false);
await db.query(`CREATE SCHEMA "${schema}"`);
await db.query(`SET search_path TO "${schema}"`);
await db.query(`
  CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL);
  CREATE TABLE products (id uuid PRIMARY KEY, seller_id uuid NOT NULL REFERENCES users, status text NOT NULL, title text NOT NULL);
  CREATE TABLE auctions (id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES products, starting_price numeric NOT NULL, current_bid numeric, min_increment numeric NOT NULL, start_at timestamptz NOT NULL, end_at timestamptz NOT NULL, status text NOT NULL);
  CREATE TABLE bids (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), auction_id uuid NOT NULL REFERENCES auctions, bidder_id uuid NOT NULL REFERENCES users, amount numeric NOT NULL, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (bidder_id, request_id));
  CREATE TABLE auction_results (auction_id uuid PRIMARY KEY REFERENCES auctions, winning_bid_id uuid REFERENCES bids, winner_id uuid REFERENCES users, winning_amount numeric, closed_at timestamptz DEFAULT now());
  CREATE TABLE orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), auction_id uuid UNIQUE REFERENCES auctions, buyer_id uuid NOT NULL REFERENCES users, seller_id uuid NOT NULL REFERENCES users, winning_amount numeric NOT NULL, status text NOT NULL, updated_at timestamptz DEFAULT now(), force_fail boolean NOT NULL DEFAULT false, CHECK (NOT (force_fail AND status = 'paid')));
  CREATE TABLE payment_attempts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders, status text NOT NULL, amount numeric NOT NULL, currency text NOT NULL, provider text NOT NULL, provider_order_id text UNIQUE, provider_payment_id text UNIQUE, verified_at timestamptz, updated_at timestamptz DEFAULT now());
  CREATE TABLE payment_webhook_events (event_id text PRIMARY KEY, event_type text NOT NULL, payment_attempt_id uuid NOT NULL REFERENCES payment_attempts, provider_payment_id text NOT NULL);
  CREATE TABLE order_shipments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL UNIQUE REFERENCES orders, carrier text NOT NULL, tracking_number text NOT NULL, delivered_at timestamptz);
  CREATE TABLE order_shipping_addresses (
    order_id uuid PRIMARY KEY REFERENCES orders,
    full_name text NOT NULL,
    phone text NOT NULL,
    address_line1 text NOT NULL,
    address_line2 text,
    city text NOT NULL,
    state text NOT NULL,
    postal_code text NOT NULL,
    country text NOT NULL
  );
  CREATE TABLE order_fulfillment_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders, actor_id uuid NOT NULL REFERENCES users, event_type text NOT NULL);
  CREATE TABLE notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users, auction_id uuid REFERENCES auctions, order_id uuid REFERENCES orders, type text, title text, message text, event_key text UNIQUE, is_read boolean DEFAULT false, created_at timestamptz DEFAULT now());
`);

// The application pool can only get independently verified isolated connections.
process.env.PGDATABASE = 'bidmob_mock_only';
process.env.PGHOST = '127.0.0.1';
process.env.RAZORPAY_MODE = 'test';
process.env.RAZORPAY_KEY_ID = 'rzp_test_synthetic';
process.env.RAZORPAY_WEBHOOK_SECRET = 'synthetic-phase2-secret';
const { default: appPool } = await import('../src/db.js');
appPool.connect = () => verifiedConnection();
appPool.query = async (...args) => { const c = await verifiedConnection(); try { return await c.query(...args); } finally { c.release(); } };
const { handleRazorpayWebhook } = await import('../src/routes/razorpay-webhook.js');
const { default: bidRoutes } = await import('../src/routes/bid.routes.js');
const { default: orderRoutes } = await import('../src/routes/order.routes.js');
const { startAuctionCloser } = await import('../src/services/auction-closer.js');
const io = { to() { return { emit() {} }; } };
const app = { get() { return io; } };
const handler = (router, route, method) => router.stack.find(layer => layer.route?.path === route && layer.route.methods[method]).route.stack.at(-1).handle;
const bidHandler = handler(bidRoutes, '/:id/bids', 'post');
const shipHandler = handler(orderRoutes, '/:id/ship', 'post');
const deliverHandler = handler(orderRoutes, '/:id/confirm-delivery', 'post');
function response() { return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } }; }
const seller = randomUUID(), buyer = randomUUID(), other = randomUUID();
await db.query('INSERT INTO users (id, name) VALUES ($1,$4),($2,$5),($3,$6)', [seller, buyer, other, 'Synthetic seller', 'Synthetic buyer', 'Synthetic other']);
async function auction(expired = false) {
  const product = randomUUID(), id = randomUUID();
  await db.query("INSERT INTO products (id,seller_id,status,title) VALUES ($1,$2,'published','Synthetic product')", [product, seller]);
  await db.query("INSERT INTO auctions (id,product_id,starting_price,min_increment,start_at,end_at,status) VALUES ($1,$2,10,1,now()-interval '1 hour',CASE WHEN $3 THEN now()-interval '1 second' ELSE now()+interval '1 hour' END,'live')", [id, product, expired]);
  return id;
}
async function order(status = 'awaiting_payment', forceFail = false) {
  const id = randomUUID(), auctionId = await auction();
  await db.query('INSERT INTO orders (id,auction_id,buyer_id,seller_id,winning_amount,status,force_fail) VALUES ($1,$2,$3,$4,10,$5,$6)', [id, auctionId, buyer, seller, status, forceFail]);
  const attempt = randomUUID(), gateway = `synthetic_${randomUUID()}`;
  await db.query("INSERT INTO payment_attempts (id,order_id,status,amount,currency,provider,provider_order_id) VALUES ($1,$2,'pending',10,'INR','razorpay',$3)", [attempt, id, gateway]);
  return { id, attempt, gateway, paymentId: `synthetic_payment_${attempt}` };
}
async function webhook(fixture, { eventId = randomUUID(), paymentId = fixture.paymentId, amount = 1000, currency = 'INR', gateway = fixture.gateway, badSignature = false } = {}) {
  const body = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: gateway, amount, currency, status: 'captured' } } } }));
  const signature = badSignature ? '0'.repeat(64) : createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
  const res = response();
  await handleRazorpayWebhook({ body, get(name) { return name === 'x-razorpay-signature' ? signature : eventId; } }, res);
  return res;
}
async function placeBid(id, user, amount, requestId = randomUUID()) {
  const res = response();
  await bidHandler({ params: { id }, userId: user, body: { amount, requestId }, app }, res);
  return res;
}
async function fulfill(fn, id, user) {
  const res = response();
  await fn({ params: { id }, userId: user, body: { carrier: 'Synthetic Courier', trackingNumber: 'TEST123' }, app }, res);
  return res;
}

test('network guard rejects gateway connections before any socket opens', () => {
  const socket = new net.Socket();
  assert.throws(() => socket.connect(443, 'api.razorpay.com'), /Network denied/);
  socket.destroy();
});

test('simultaneous identical signed webhooks create one event and one payment transition', async () => {
  const f = await order(); const eventId = randomUUID();
  const results = await Promise.all(Array.from({ length: 6 }, () => webhook(f, { eventId })));
  assert.ok(results.every(r => r.statusCode === 200));
  assert.equal(results.filter(r => r.body.paymentConfirmed).length, 1);
  assert.equal(results.filter(r => r.body.duplicate).length, 5);
  const rows = await db.query('SELECT o.status, pa.status AS payment_status, (SELECT count(*)::int FROM payment_webhook_events e WHERE e.payment_attempt_id=pa.id) AS events FROM orders o JOIN payment_attempts pa ON pa.order_id=o.id WHERE o.id=$1', [f.id]);
  assert.deepEqual(rows.rows[0], { status: 'paid', payment_status: 'succeeded', events: 1 });
});

test('different concurrent event IDs for the same payment stay idempotent', async () => {
  const f = await order();
  const results = await Promise.all(Array.from({ length: 5 }, () => webhook(f)));
  assert.ok(results.every(r => r.statusCode === 200));
  assert.equal(results.filter(r => r.body.paymentConfirmed).length, 1);
  assert.equal(results.filter(r => r.body.alreadyPaid).length, 4);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM payment_webhook_events WHERE payment_attempt_id=$1', [f.attempt])).rows[0].n, 5);
});

test('conflicting simultaneous captures cannot replace a confirmed payment', async () => {
  const f = await order();
  const results = await Promise.all([webhook(f), webhook(f, { paymentId: `synthetic_other_${randomUUID()}` })]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 503]);
  const row = (await db.query('SELECT o.status, pa.status AS payment_status, pa.provider_payment_id, (SELECT count(*)::int FROM payment_webhook_events WHERE payment_attempt_id=pa.id) AS events FROM orders o JOIN payment_attempts pa ON pa.order_id=o.id WHERE o.id=$1', [f.id])).rows[0];
  assert.equal(row.status, 'paid');
  assert.equal(row.payment_status, 'succeeded');
  assert.ok(row.provider_payment_id);
  assert.equal(row.events, 1);
});

test('invalid signature, amount, currency and unknown gateway cannot mark an order paid', async () => {
  const f = await order();
  for (const options of [{ badSignature: true }, { amount: 999 }, { currency: 'USD' }, { gateway: 'synthetic_unknown' }]) {
    const r = await webhook(f, options);
    assert.notEqual(r.statusCode, 200);
  }
  const row = (await db.query('SELECT o.status, pa.status AS payment_status, (SELECT count(*)::int FROM payment_webhook_events WHERE payment_attempt_id=pa.id) AS events FROM orders o JOIN payment_attempts pa ON pa.order_id=o.id WHERE o.id=$1', [f.id])).rows[0];
  assert.deepEqual(row, { status: 'awaiting_payment', payment_status: 'pending', events: 0 });
});

test('a captured payment ID cannot be attributed to a different order', async () => {
  const first = await order(), second = await order();
  assert.equal((await webhook(first)).statusCode, 200);
  assert.equal((await webhook(second, { paymentId: first.paymentId })).statusCode, 503);
  const row = (await db.query('SELECT o.status, pa.status AS payment_status, pa.provider_payment_id, (SELECT count(*)::int FROM payment_webhook_events WHERE payment_attempt_id=pa.id) AS events FROM orders o JOIN payment_attempts pa ON pa.order_id=o.id WHERE o.id=$1', [second.id])).rows[0];
  assert.deepEqual(row, { status: 'awaiting_payment', payment_status: 'pending', provider_payment_id: null, events: 0 });
});

test('stored order amount and attempt currency must match the capture', async () => {
  const badAmount = await order(), badCurrency = await order();
  await db.query('UPDATE orders SET winning_amount=11 WHERE id=$1', [badAmount.id]);
  await db.query("UPDATE payment_attempts SET currency='USD' WHERE id=$1", [badCurrency.attempt]);
  assert.equal((await webhook(badAmount)).statusCode, 503);
  assert.equal((await webhook(badCurrency)).statusCode, 503);
  const rows = (await db.query('SELECT status FROM orders WHERE id = ANY($1::uuid[]) ORDER BY id', [[badAmount.id, badCurrency.id]])).rows;
  assert.ok(rows.every(row => row.status === 'awaiting_payment'));
});

test('failure after payment update rolls back payment, event and order', async () => {
  const f = await order('awaiting_payment', true);
  const r = await webhook(f);
  assert.equal(r.statusCode, 503);
  const row = (await db.query('SELECT o.status, pa.status AS payment_status, pa.provider_payment_id, (SELECT count(*)::int FROM payment_webhook_events WHERE payment_attempt_id=pa.id) AS events FROM orders o JOIN payment_attempts pa ON pa.order_id=o.id WHERE o.id=$1', [f.id])).rows[0];
  assert.deepEqual(row, { status: 'awaiting_payment', payment_status: 'pending', provider_payment_id: null, events: 0 });
});

test('captured payment replay preserves paid, shipped and delivered status', async () => {
  for (const state of ['paid', 'shipped', 'delivered']) {
    const f = await order();
    assert.equal((await webhook(f)).statusCode, 200);
    await db.query('UPDATE orders SET status=$2 WHERE id=$1', [f.id, state]);
    assert.equal((await webhook(f)).body.alreadyPaid, true);
    assert.equal((await db.query('SELECT status FROM orders WHERE id=$1', [f.id])).rows[0].status, state);
  }
});

test('competing equal bids serialize and only one is accepted', async () => {
  const id = await auction();
  const results = await Promise.all([placeBid(id, buyer, '10.00'), placeBid(id, other, '10.00')]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [201, 409]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM bids WHERE auction_id=$1', [id])).rows[0].n, 1);
});

test('concurrent duplicate request IDs store one bid and reject conflicting reuse', async () => {
  const id = await auction(), requestId = randomUUID();
  const results = await Promise.all(Array.from({ length: 5 }, () => placeBid(id, buyer, '10.00', requestId)));
  assert.equal(results.filter(r => r.statusCode === 201).length, 1);
  assert.equal(results.filter(r => r.body.alreadyProcessed).length, 4);
  assert.equal((await placeBid(id, buyer, '11.00', requestId)).statusCode, 409);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM bids WHERE auction_id=$1', [id])).rows[0].n, 1);
});

test('same bidder request ID across two auctions stores at most one bid', async () => {
  const first = await auction(), second = await auction(), requestId = randomUUID();
  const results = await Promise.all([placeBid(first, buyer, '10.00', requestId), placeBid(second, buyer, '10.00', requestId)]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [201, 409]);
  const row = (await db.query('SELECT count(*)::int AS n FROM bids WHERE bidder_id=$1 AND request_id=$2', [buyer, requestId])).rows[0];
  assert.equal(row.n, 1);
});

async function deadlineRace(holdAcceptedBid) {
  const id = await auction();
  const deadline = (await db.query("UPDATE auctions SET end_at=clock_timestamp()+interval '3 seconds' WHERE id=$1 RETURNING end_at", [id])).rows[0].end_at;
  if (!holdAcceptedBid) await db.query('INSERT INTO bids(auction_id,bidder_id,amount,request_id) VALUES ($1,$2,10,$3)', [id, buyer, randomUUID()]);
  const blocker = holdAcceptedBid ? null : await verifiedConnection();
  if (blocker) { await blocker.query('BEGIN'); await blocker.query('SELECT id FROM auctions WHERE id=$1 FOR UPDATE', [id]); }
  let signalBid, releaseBid, signalCloser;
  const bidReached = new Promise(resolve => { signalBid = resolve; });
  const bidGate = new Promise(resolve => { releaseBid = resolve; });
  const closerReached = new Promise(resolve => { signalCloser = resolve; });
  let completed = 0;
  const originalConnect = appPool.connect, originalInterval = globalThis.setInterval;
  const trackedIo = { to() { return { emit(name) { if (name === 'auction:ended') completed++; } }; } };
  try {
    appPool.connect = async () => {
      const client = await originalConnect();
      const query = client.query.bind(client);
      client.query = async (...args) => {
        const sql = String(args[0]);
        if (/FOR UPDATE OF a/.test(sql) && !holdAcceptedBid) signalBid();
        if (/WHERE id = \$1\s+AND status = 'live'/.test(sql)) signalCloser();
        const result = await query(...args);
        if (sql === 'SELECT clock_timestamp() AS current_time' && holdAcceptedBid) {
          signalBid(result.rows[0].current_time);
          await bidGate;
        }
        return result;
      };
      return client;
    };
    const bid = placeBid(id, holdAcceptedBid ? buyer : other, holdAcceptedBid ? '10.00' : '20.00');
    const reachedAt = await Promise.race([bidReached, new Promise((_, reject) => setTimeout(() => reject(new Error('Bid did not reach boundary')), 5000))]);
    if (holdAcceptedBid) assert.ok(reachedAt < deadline, 'Bid must validate before the deadline');
    else assert.equal((await db.query('SELECT clock_timestamp() < end_at AS before_deadline FROM auctions WHERE id=$1', [id])).rows[0].before_deadline, true, 'Bid must be queued before the deadline');
    await db.query('SELECT pg_sleep(GREATEST(EXTRACT(EPOCH FROM (end_at-clock_timestamp()))+0.05,0)) FROM auctions WHERE id=$1', [id]);
    globalThis.setInterval = () => ({ unref() {} });
    startAuctionCloser(trackedIo);
    globalThis.setInterval = originalInterval;
    await Promise.race([closerReached, new Promise((_, reject) => setTimeout(() => reject(new Error('Closer did not reach auction lock')), 5000))]);
    if (blocker) await blocker.query('COMMIT');
    releaseBid();
    const result = await bid;
    assert.equal(result.statusCode, holdAcceptedBid ? 201 : 409);
    const finishBy = Date.now() + 5000;
    while (!completed && Date.now() < finishBy) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(completed, 1);
    const row = (await db.query('SELECT (SELECT count(*)::int FROM auction_results WHERE auction_id=$1) AS results, (SELECT count(*)::int FROM orders WHERE auction_id=$1) AS orders, (SELECT count(*)::int FROM bids WHERE auction_id=$1) AS bids, (SELECT winner_id FROM auction_results WHERE auction_id=$1) AS winner', [id])).rows[0];
    assert.deepEqual(row, { results: 1, orders: 1, bids: 1, winner: buyer });
  } finally {
    releaseBid();
    if (blocker) { await blocker.query('ROLLBACK').catch(() => {}); blocker.release(); }
    appPool.connect = originalConnect;
    globalThis.setInterval = originalInterval;
  }
}

test('bid validated before deadline wins even while closer waits for its lock', async () => {
  await deadlineRace(true);
});

test('bid queued before deadline is rejected when its lock is acquired after expiry', async () => {
  await deadlineRace(false);
});

test('closing workers and a late bid create exactly one winner and one order', async () => {
  const id = await auction(true), bidId = randomUUID();
  await db.query('INSERT INTO bids(id,auction_id,bidder_id,amount,request_id) VALUES ($1,$2,$3,15,$4)', [bidId,id,buyer,randomUUID()]);
  let emissions = 0;
  let selected = 0, closedAttempts = 0;
  let releaseSchedulers;
  const schedulersReady = new Promise(resolve => { releaseSchedulers = resolve; });
  const trackedIo = { to() { return { emit(name) { if (name === 'auction:ended') emissions++; } }; } };
  const originalInterval = globalThis.setInterval;
  const originalQuery = appPool.query, originalPoolConnect = appPool.connect;
  try {
    // Both scheduler scans must see the expired auction before either closes it.
    appPool.query = async (...args) => {
      const result = await originalQuery(...args);
      if (String(args[0]).includes('ORDER BY end_at ASC')) {
        assert.ok(result.rows.some(row => row.id === id));
        if (++selected === 2) releaseSchedulers();
        await schedulersReady;
      }
      return result;
    };
    appPool.connect = async () => {
      const client = await originalPoolConnect();
      const query = client.query.bind(client), release = client.release.bind(client);
      let closer = false;
      client.query = (...args) => { if (/WHERE id = \$1\s+AND status = 'live'/.test(String(args[0]))) closer = true; return query(...args); };
      client.release = () => { if (closer) closedAttempts++; release(); };
      return client;
    };
    globalThis.setInterval = () => ({ unref() {} });
    startAuctionCloser(trackedIo);
    startAuctionCloser(trackedIo);
    globalThis.setInterval = originalInterval;
    const late = await placeBid(id, other, '20.00');
    assert.equal(late.statusCode, 409);
    const deadline = Date.now() + 5000;
    while (closedAttempts < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(selected, 2);
    assert.equal(closedAttempts, 2);
    assert.equal(emissions, 1);
    const result = await db.query('SELECT (SELECT count(*)::int FROM auction_results WHERE auction_id=$1) AS results, (SELECT count(*)::int FROM orders WHERE auction_id=$1) AS orders, (SELECT count(*)::int FROM bids WHERE auction_id=$1) AS bids, (SELECT winner_id FROM auction_results WHERE auction_id=$1) AS winner', [id]);
    assert.deepEqual(result.rows[0], { results: 1, orders: 1, bids: 1, winner: buyer });
  } finally {
    globalThis.setInterval = originalInterval;
    appPool.query = originalQuery;
    appPool.connect = originalPoolConnect;
  }
});

test('shipping and delivery authorize owners and repeat safely under concurrency', async () => {
  const f = await order();
  assert.equal((await webhook(f)).statusCode, 200);
  await db.query(
    `INSERT INTO order_shipping_addresses (
       order_id, full_name, phone, address_line1, address_line2,
       city, state, postal_code, country
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [f.id, 'Synthetic Buyer', '9876543210', '12 MG Road', null, 'Bengaluru', 'Karnataka', '560001', 'India']
  );
  assert.equal((await fulfill(shipHandler, f.id, other)).statusCode, 404);
  assert.equal((await fulfill(shipHandler, f.id, buyer)).statusCode, 404);
  assert.equal((await fulfill(deliverHandler, f.id, other)).statusCode, 404);
  const shipments = await Promise.all([fulfill(shipHandler, f.id, seller), fulfill(shipHandler, f.id, seller)]);
  assert.deepEqual(shipments.map(r => r.statusCode).sort(), [200, 201]);
  assert.equal(shipments.filter(r => r.body.alreadyProcessed).length, 1);
  assert.equal((await fulfill(deliverHandler, f.id, seller)).statusCode, 404);
  const deliveries = await Promise.all([fulfill(deliverHandler, f.id, buyer), fulfill(deliverHandler, f.id, buyer)]);
  assert.ok(deliveries.every(r => r.statusCode === 200));
  assert.equal(deliveries.filter(r => r.body.alreadyConfirmed).length, 1);
  const row = (await db.query("SELECT o.status,(SELECT count(*)::int FROM order_shipments WHERE order_id=o.id) AS shipments,(SELECT count(*)::int FROM order_fulfillment_events WHERE order_id=o.id AND event_type='shipped') AS shipped,(SELECT count(*)::int FROM order_fulfillment_events WHERE order_id=o.id AND event_type='delivered') AS delivered FROM orders o WHERE o.id=$1", [f.id])).rows[0];
  assert.deepEqual(row, { status: 'delivered', shipments: 1, shipped: 1, delivered: 1 });
});

after(async () => {
  await appPool.end();
  clients.delete(db);
  await db.end();
  await Promise.all([...clients].map(client => client.end()));
  net.Socket.prototype.connect = originalConnect;
});
