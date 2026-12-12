import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.PGDATABASE = 'bidmob_mock_only';
process.env.PGHOST = '127.0.0.1';
const { default: pg } = await import('pg');
pg.Client.prototype.connect = function () { throw new Error('PostgreSQL connections forbidden'); };
const { default: pool } = await import('../src/db.js');
const { default: router } = await import('../src/routes/marketplace.routes.js');
const list = router.stack.find(layer => layer.route?.path === '/auctions').route.stack[0].handle;
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const category = '00000000-0000-4000-8000-000000000001';

test('listing binds filters, escapes wildcard characters and returns pagination metadata', async () => {
  let captured;
  pool.query = async (sql, values) => { captured = { sql, values }; return { rows: [{ total: 3, id: category, listing_price: '12' }] }; };
  const res = response();
  await list({ query: { search: '100%_safe', category, minPrice: '1.25', maxPrice: '20', sort: 'highest_price', page: '2', limit: '1' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured.values, ['%100\\%\\_safe%', category, 1.25, 20, 1, 1]);
  assert.match(captured.sql, /listing_price DESC, id ASC/);
  for (const clause of ["a.status = 'live'", 'a.start_at <= NOW()', 'a.end_at > NOW()', "p.status = 'published'"]) assert.ok(captured.sql.includes(clause));
  assert.deepEqual(res.body.pagination, { page: 2, limit: 1, total: 3, totalPages: 3 });
  assert.equal(res.body.count, 1);
  assert.equal('listing_price' in res.body.data[0], false);
});

test('all sorts are allowlisted and empty pages retain totals', async () => {
  for (const [sort, order] of Object.entries({ ending_soon: 'end_at ASC', newest: 'start_at DESC', lowest_price: 'listing_price ASC', highest_price: 'listing_price DESC' })) {
    pool.query = async sql => { assert.ok(sql.includes(order)); return { rows: [{ total: 2, id: null }] }; };
    const res = response(); await list({ query: { sort, page: '9' } }, res);
    assert.deepEqual(res.body.data, []); assert.equal(res.body.pagination.total, 2);
  }
});

test('invalid parameters are rejected before database access', async () => {
  pool.query = async () => { throw new Error('must not query'); };
  for (const query of [{page:'0'}, {limit:'101'}, {page:'1.5'}, {category:'bad'}, {minPrice:'-1'}, {maxPrice:'1.234'}, {minPrice:'10',maxPrice:'2'}, {sort:'id; DROP TABLE auctions'}, {search:['x','y']}, {search:'x'.repeat(201)}]) {
    const res = response(); await list({ query }, res); assert.equal(res.statusCode, 400, JSON.stringify(query));
  }
});
after(async () => pool.end());
