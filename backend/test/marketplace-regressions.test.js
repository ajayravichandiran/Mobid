import { test, after } from 'node:test';
import assert from 'node:assert/strict';

// All SQL is intercepted below; a missing mock must never reach PostgreSQL.
process.env.PGDATABASE = 'bidmob_mock_only';
process.env.PGHOST = '127.0.0.1';
const { default: pg } = await import('pg');
pg.Client.prototype.connect = function () { throw new Error('PostgreSQL connections forbidden in mock tests'); };
const { default: pool } = await import('../src/db.js');
pool.query = async () => { throw new Error('Unexpected database query'); };
pool.connect = async () => { throw new Error('Database connections forbidden in mock tests'); };
const { default: storefront } = await import('../src/routes/seller-storefront.routes.js');
const { default: marketplace } = await import('../src/routes/marketplace.routes.js');
const { startWatchlistReminderWorker } = await import('../src/jobs/watchlist-reminders.js');

const id = '00000000-0000-4000-8000-000000000001';
const handler = (router, path) => router.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } };
}

test('storefront selects currently live published auctions', async () => {
  let listingSql = '';
  pool.query = async sql => {
    if (sql.includes('FROM users')) return { rows: [{ id }] };
    if (sql.includes('FROM auctions')) { listingSql = sql; return { rows: [{ auction_id: id }] }; }
    if (sql.includes('COUNT(*)')) return { rows: [{ total_reviews: 0 }] };
    return { rows: [] };
  };
  const res = response();
  await handler(storefront, '/:sellerId')({ params: { sellerId: id } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.active_listings[0].auction_id, id);
  assert.match(listingSql, /a\.status = 'live'/);
  assert.match(listingSql, /a\.start_at <= NOW\(\)/);
  assert.match(listingSql, /a\.end_at > NOW\(\)/);
  assert.match(listingSql, /p\.status = 'published'/);
});

test('auction details select and return winner fields', async () => {
  let sql;
  pool.query = async query => { sql = query; return { rows: [{ id, has_winner: true, winning_amount: '10.00' }] }; };
  const res = response();
  await handler(marketplace, '/auctions/:id')({ params: { id } }, res);
  assert.equal(res.body.data.has_winner, true);
  assert.equal(res.body.data.winning_amount, '10.00');
  assert.match(sql, /LEFT JOIN auction_results ar ON ar\.auction_id = a\.id/);
  assert.match(sql, /ar\.winning_amount/);
  assert.match(sql, /ar\.winner_id IS NOT NULL/);
});

test('reminder worker queries live auctions and emits to the owner room', async () => {
  const queries = [];
  let room;
  let emitted;
  let complete;
  const done = new Promise(resolve => { complete = resolve; });
  pool.query = async query => {
    queries.push(query);
    return { rows: [{ user_id: id }] };
  };
  const stop = startWatchlistReminderWorker({
    to(name) {
      room = name;
      return {
        emit(event) {
          emitted = event;
          complete();
        }
      };
    }
  });
  try {
    await done;
    assert.ok(queries.some(query => /a\.status = 'live'/.test(query)));
    assert.equal(room, `user:${id}`);
    assert.equal(emitted, 'notification:new');
  } finally {
    stop();
  }
});

after(async () => { await pool.end(); });
