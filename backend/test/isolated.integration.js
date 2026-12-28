import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';

// Fixed settings only: never consume development credentials or PGDATABASE.
// Verify the running cluster's on-disk identity before issuing any write.
const config = { host: '127.0.0.1', port: 59487, user: 'bidmob_test_runner', database: 'bidmob_test', connectionTimeoutMillis: 3000 };
const expectedDirectory = path.resolve(
  process.env.CI === 'true' && process.env.QA_POSTGRES_DATA_DIR
    ? process.env.QA_POSTGRES_DATA_DIR
    : path.resolve(import.meta.dirname, '../../qa-postgres/data'),
).toLowerCase();
const expectedServerPort =
  process.env.CI === 'true' && process.env.QA_POSTGRES_SERVER_PORT
    ? process.env.QA_POSTGRES_SERVER_PORT
    : String(config.port);
function assertConfig(options) {
  if (options.host !== '127.0.0.1' || options.port !== 59487 || options.user !== 'bidmob_test_runner' || options.database !== 'bidmob_test') {
    throw new Error('Refusing non-isolated database configuration');
  }
}
assertConfig(config);
const client = new pg.Client(config);
await client.connect();
const identity = (await client.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('port') AS port, current_user AS username")).rows[0];
if (identity.db !== 'bidmob_test' || identity.port !== expectedServerPort || identity.username !== config.user || path.resolve(identity.dir).toLowerCase() !== expectedDirectory) {
  await client.end();
  throw new Error('Refusing unrecognized PostgreSQL cluster');
}

process.env.PGDATABASE = 'bidmob_mock_only';
process.env.PGHOST = '127.0.0.1';
const { default: pool } = await import('../src/db.js');
// Routes are limited to this already-verified connection, including worker SQL.
let pendingQuery = Promise.resolve();
const safeQuery = (...args) => {
  const result = pendingQuery.then(() => client.query(...args));
  pendingQuery = result.catch(() => {});
  return result;
};
pool.query = safeQuery;
pool.connect = async () => { throw new Error('Unexpected pool connection'); };
const { default: storefront } = await import('../src/routes/seller-storefront.routes.js');
const { default: marketplace } = await import('../src/routes/marketplace.routes.js');
const { default: watchlist } = await import('../src/routes/watchlist.routes.js');
const { default: orders } = await import('../src/routes/order.routes.js');
const { startWatchlistReminderWorker } = await import('../src/jobs/watchlist-reminders.js');

await client.query(`CREATE SCHEMA IF NOT EXISTS bidmob_qa;
  SET search_path TO bidmob_qa;
  CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY, name text NOT NULL, created_at timestamptz DEFAULT now());
  CREATE TABLE IF NOT EXISTS categories (id uuid PRIMARY KEY, name text NOT NULL);
  CREATE TABLE IF NOT EXISTS products (id uuid PRIMARY KEY, seller_id uuid REFERENCES users, category_id uuid REFERENCES categories, title text, description text, condition text, status text);
  CREATE TABLE IF NOT EXISTS auctions (id uuid PRIMARY KEY, product_id uuid REFERENCES products, starting_price numeric, current_bid numeric, min_increment numeric, start_at timestamptz, end_at timestamptz, status text);
  CREATE TABLE IF NOT EXISTS auction_results (auction_id uuid PRIMARY KEY REFERENCES auctions, winner_id uuid REFERENCES users, winning_amount numeric, closed_at timestamptz);
  CREATE TABLE IF NOT EXISTS product_images (id uuid PRIMARY KEY, product_id uuid REFERENCES products, image_url text, sort_order integer);
  CREATE TABLE IF NOT EXISTS bids (id uuid PRIMARY KEY, auction_id uuid REFERENCES auctions);
  CREATE TABLE IF NOT EXISTS seller_reviews (id uuid PRIMARY KEY, seller_id uuid REFERENCES users, rating integer, comment text, created_at timestamptz DEFAULT now());
  CREATE TABLE IF NOT EXISTS orders (id uuid PRIMARY KEY, buyer_id uuid REFERENCES users, seller_id uuid REFERENCES users, status text);
  ALTER TABLE seller_reviews ADD COLUMN IF NOT EXISTS order_id uuid UNIQUE REFERENCES orders;
  ALTER TABLE seller_reviews ADD COLUMN IF NOT EXISTS buyer_id uuid REFERENCES users;
  ALTER TABLE seller_reviews ALTER COLUMN id SET DEFAULT gen_random_uuid();
  CREATE TABLE IF NOT EXISTS auction_watchlist (user_id uuid REFERENCES users, auction_id uuid REFERENCES auctions, saved_at timestamptz DEFAULT now(), PRIMARY KEY(user_id, auction_id));
  CREATE TABLE IF NOT EXISTS notifications (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id uuid REFERENCES users, auction_id uuid REFERENCES auctions, order_id uuid, type text, title text, message text, event_key text UNIQUE, is_read boolean DEFAULT false, created_at timestamptz DEFAULT now());`);

const seller = randomUUID(), buyer = randomUUID(), category = randomUUID();
const live = randomUUID(), future = randomUUID(), ended = randomUUID();
const liveProduct = randomUUID(), futureProduct = randomUUID(), endedProduct = randomUUID();
const orderId = randomUUID();
await client.query('INSERT INTO users(id, name) VALUES ($1, $3), ($2, $4)', [seller, buyer, 'Synthetic Seller', 'Synthetic Buyer']);
await client.query('INSERT INTO categories(id, name) VALUES ($1, $2)', [category, 'Synthetic Category']);
await client.query("INSERT INTO products(id, seller_id, category_id, title, description, condition, status) VALUES ($1,$4,$5,'Synthetic live','Synthetic description','New','published'), ($2,$4,$5,'Synthetic future','Synthetic description','New','published'), ($3,$4,$5,'Synthetic ended','Synthetic description','New','published')", [liveProduct, futureProduct, endedProduct, seller, category]);
await client.query("INSERT INTO auctions(id, product_id, starting_price, min_increment, start_at, end_at, status) VALUES ($1,$4,1,1,now()-interval '1 hour',now()+interval '10 minutes','live'), ($2,$5,1,1,now()+interval '1 minute',now()+interval '1 hour','live'), ($3,$6,1,1,now()-interval '2 hours',now()-interval '1 hour','ended')", [live, future, ended, liveProduct, futureProduct, endedProduct]);
await client.query('INSERT INTO auction_results(auction_id, winner_id, winning_amount, closed_at) VALUES ($1, $2, 12, now())', [ended, buyer]);
await client.query('INSERT INTO auction_watchlist(user_id, auction_id) VALUES ($1, $2)', [buyer, live]);
await client.query("INSERT INTO orders(id, buyer_id, seller_id, status) VALUES ($1, $2, $3, 'delivered')", [orderId, buyer, seller]);

const handler = (router, route) => router.stack.find(layer => layer.route?.path === route).route.stack[0].handle;
function response() { return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } }; }

test('connection guard rejects development database names and untrusted endpoints', () => {
  assert.throws(() => assertConfig({ ...config, database: 'bidmob_db' }), /Refusing/);
  assert.throws(() => assertConfig({ ...config, host: 'example.invalid' }), /Refusing/);
  assert.throws(() => assertConfig({ ...config, port: 5432 }), /Refusing/);
});

test('actual PostgreSQL: storefront excludes scheduled and ended auctions', async () => {
  const res = response();
  await handler(storefront, '/:sellerId')({ params: { sellerId: seller } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.active_listings.map(row => row.auction_id), [live]);
});

test('actual PostgreSQL: auction details include stored winner', async () => {
  const res = response();
  await handler(marketplace, '/auctions/:id')({ params: { id: ended } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.has_winner, true);
  assert.equal(Number(res.body.data.winning_amount), 12);
});

test('actual PostgreSQL: live watch generates one reminder even on repeat', async () => {
  async function runWorker() {
    let resolveQuery;
    const done = new Promise(resolve => { resolveQuery = resolve; });
    pool.query = async (...args) => { try { return await safeQuery(...args); } finally { resolveQuery(); } };
    const stop = startWatchlistReminderWorker({ to() { return { emit() {} }; } });
    try { await done; } finally { stop(); }
  }
  await runWorker();
  await runWorker();
  const result = await client.query('SELECT count(*)::int AS count FROM notifications WHERE user_id = $1 AND auction_id = $2', [buyer, live]);
  assert.equal(result.rows[0].count, 1);
});

test('actual PostgreSQL: watchlist status and removal are scoped to user', async () => {
  const status = watchlist.stack.find(layer => layer.route?.path === '/:auctionId/status').route.stack[0].handle;
  const remove = watchlist.stack.find(layer => layer.route?.path === '/:auctionId' && layer.route.methods.delete).route.stack[0].handle;
  const req = { params: { auctionId: live }, userId: seller };
  const res = response();
  await status(req, res);
  assert.equal(res.body.saved, false);
  await remove(req, res);
  assert.equal(res.body.removed, false);
  req.userId = buyer;
  await status(req, res);
  assert.equal(res.body.saved, true);
});

test('actual PostgreSQL: only the delivered order buyer can create a review', async () => {
  const review = orders.stack.find(layer => layer.route?.path === '/:id/review').route.stack[0].handle;
  const req = { params: { id: orderId }, userId: seller, body: { rating: 5, comment: 'Synthetic review' } };
  const res = response();
  await review(req, res);
  assert.equal(res.statusCode, 404);
  req.userId = buyer;
  await review(req, res);
  assert.equal(res.statusCode, 201);
  await review(req, res);
  assert.equal(res.body.alreadyReviewed, true);
});

after(async () => { await pool.end(); await client.end(); });
