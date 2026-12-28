import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import pg from 'pg';

// Connect only to the dedicated QA cluster and verify its disk identity before writes.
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
const client = new pg.Client(config);
await client.connect();
const identity = (await client.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('port') AS port, current_user AS username")).rows[0];
if (identity.db !== config.database || identity.port !== expectedServerPort || identity.username !== config.user || path.resolve(identity.dir).toLowerCase() !== expectedDirectory) {
  await client.end(); throw new Error('Refusing unrecognized PostgreSQL cluster');
}
process.env.PGDATABASE = 'bidmob_mock_only';
process.env.PGHOST = '127.0.0.1';
const { default: pool } = await import('../src/db.js');
pool.query = (...args) => client.query(...args);
pool.connect = async () => { throw new Error('Unexpected connection'); };
const { default: router } = await import('../src/routes/marketplace.routes.js');
await client.query(`CREATE TEMP TABLE categories (id uuid PRIMARY KEY, name text);
CREATE TEMP TABLE products (id uuid PRIMARY KEY, category_id uuid, title text, description text, condition text, status text);
CREATE TEMP TABLE auctions (id uuid PRIMARY KEY, product_id uuid, starting_price numeric, current_bid numeric, min_increment numeric, start_at timestamptz, end_at timestamptz, status text);
CREATE TEMP TABLE auction_results (auction_id uuid, winner_id uuid, winning_amount numeric, closed_at timestamptz);
CREATE TEMP TABLE product_images (id uuid, product_id uuid, image_url text, sort_order int);
CREATE TEMP TABLE bids (id uuid, auction_id uuid);
INSERT INTO categories VALUES ('00000000-0000-4000-8000-000000000001', 'Electronics'), ('00000000-0000-4000-8000-000000000002', 'Books');
INSERT INTO products SELECT md5(i::text)::uuid, CASE WHEN i = 55 THEN '00000000-0000-4000-8000-000000000002'::uuid ELSE '00000000-0000-4000-8000-000000000001'::uuid END, CASE WHEN i = 55 THEN 'Needle 100%_item' ELSE 'Item ' || i END, 'Description', 'New', CASE WHEN i = 58 THEN 'draft' ELSE 'published' END FROM generate_series(1,58) i;
INSERT INTO auctions SELECT md5(('auction' || i)::text)::uuid, md5(i::text)::uuid, i, CASE WHEN i = 55 THEN 200 ELSE NULL END, 1, CASE WHEN i = 56 THEN now()+interval '1 hour' ELSE now()-i*interval '1 minute' END, CASE WHEN i = 57 THEN now()-interval '1 minute' ELSE now()+i*interval '1 minute' END, 'live' FROM generate_series(1,58) i;`);
const list = router.stack.find(layer => layer.route?.path === '/auctions').route.stack[0].handle;
async function request(query = {}) { const res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } }; await list({ query }, res); return res; }
test('PostgreSQL searches beyond 50 and excludes scheduled, ended and unpublished', async () => {
  const all = await request(); assert.equal(all.body.pagination.total, 55); assert.equal(all.body.data.length, 50);
  const found = await request({ search: '100%_item' }); assert.equal(found.body.pagination.total, 1); assert.equal(found.body.data[0].title, 'Needle 100%_item');
  assert.equal((await request({search:'Item 56'})).body.pagination.total, 0);
  assert.equal((await request({search:'Item 57'})).body.pagination.total, 0);
  assert.equal((await request({search:'Item 58'})).body.pagination.total, 0);
});
test('PostgreSQL filters effective prices and category, sorts and paginates', async () => {
  const filtered = await request({ category: '00000000-0000-4000-8000-000000000002', minPrice: '199', maxPrice: '201' });
  assert.equal(filtered.body.pagination.total, 1); assert.equal(filtered.body.data[0].title, 'Needle 100%_item');
  for (const [sort, expected] of [['ending_soon','Item 1'],['newest','Item 1'],['lowest_price','Item 1'],['highest_price','Needle 100%_item']]) {
    const res = await request({ sort, limit: '1' }); assert.equal(res.body.data[0].title, expected); assert.equal(res.body.pagination.totalPages, 55);
  }
  const second = await request({ sort:'lowest_price', limit:'1', page:'2' }); assert.equal(second.body.data[0].title, 'Item 2');
  const empty = await request({ page:'100' }); assert.equal(empty.body.pagination.total,55); assert.deepEqual(empty.body.data,[]);
  assert.equal((await request({sort:'invalid'})).statusCode, 400);
});
after(async () => { await pool.end(); await client.end(); });
