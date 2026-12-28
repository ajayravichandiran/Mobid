import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

const API_URL = process.env.API_URL || 'http://localhost:5000';
const api = request(API_URL);

const unique = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
const buyerEmail = `supertest.${unique}@example.com`;
const buyerPassword = `MoBidApi#${unique}`;

let token = '';
let liveAuctionId = '';
let minimumBid = '';
let minimumIncrement = '';
let validBidRequestId = '';

test('1. Catalog: GET /api/categories & GET /api/auctions?status=live', async () => {
  const catRes = await api.get('/api/categories').expect(200);
  const categories = Array.isArray(catRes.body) ? catRes.body : catRes.body.data;
  assert.ok(Array.isArray(categories), 'Categories should be an array');

  const aucRes = await api.get('/api/auctions?status=live').expect(200);
  const auctions = Array.isArray(aucRes.body) ? aucRes.body : aucRes.body.data;
  assert.ok(Array.isArray(auctions), 'Auctions should be an array');
  assert.ok(auctions.length > 0, 'Need at least 1 live auction in PostgreSQL');

  liveAuctionId = auctions[0].id;
  assert.ok(liveAuctionId, 'Live auction must have an id');
});

test('2. Auth: register, reject duplicate email, login, and verify /api/auth/me', async () => {
  // Register fresh buyer
  const regRes = await api
    .post('/api/auth/register')
    .send({ name: 'Supertest Buyer', email: buyerEmail, password: buyerPassword });

  assert.ok([200, 201].includes(regRes.status), `Expected 200/201 on register, got ${regRes.status}`);

  // Reject duplicate email
  const dupRes = await api
    .post('/api/auth/register')
    .send({ name: 'Duplicate Buyer', email: buyerEmail, password: buyerPassword });

  assert.ok([400, 409].includes(dupRes.status), `Expected 400/409 on duplicate email, got ${dupRes.status}`);
  assert.equal(dupRes.body.success, false);

  // Login and capture JWT
  const loginRes = await api
    .post('/api/auth/login')
    .send({ email: buyerEmail, password: buyerPassword })
    .expect(200);

  assert.equal(loginRes.body.success, true);
  assert.equal(typeof loginRes.body.token, 'string');
  token = loginRes.body.token;

  // /api/auth/me rejects unauthenticated requests
  await api.get('/api/auth/me').expect(401);

  // /api/auth/me succeeds with valid Bearer token
  const meRes = await api
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  assert.equal(meRes.body.success, true);
  assert.equal(meRes.body.user.email, buyerEmail.toLowerCase());
});

test('3. Bid Rules & Guards: rejects unauthenticated, invalid UUID, and under-minimum bids', async () => {
  // Fetch authoritative minimum bid
  const ruleRes = await api
    .get(`/api/auctions/${liveAuctionId}/bid-rule`)
    .expect(200);

  assert.equal(ruleRes.body.success, true);
  minimumBid = ruleRes.body.minimumBid;
  minimumIncrement = ruleRes.body.minimumIncrement;
  assert.ok(Number(minimumBid) > 0, 'minimumBid should be positive');

  // Unauthenticated bid -> 401
  await api
    .post(`/api/auctions/${liveAuctionId}/bids`)
    .send({ requestId: randomUUID(), amount: minimumBid })
    .expect(401);

  // Malformed auction ID -> 400
  await api
    .post('/api/auctions/not-a-uuid/bids')
    .set('Authorization', `Bearer ${token}`)
    .send({ requestId: randomUUID(), amount: minimumBid })
    .expect(400);

  // Missing requestId -> 400
  await api
    .post(`/api/auctions/${liveAuctionId}/bids`)
    .set('Authorization', `Bearer ${token}`)
    .send({ amount: minimumBid })
    .expect(400);

  // Below minimum bid -> 409
  const underMin = Number(minimumBid) > 1 ? (Number(minimumBid) - 1).toFixed(2) : '0.01';
  const lowRes = await api
    .post(`/api/auctions/${liveAuctionId}/bids`)
    .set('Authorization', `Bearer ${token}`)
    .send({ requestId: randomUUID(), amount: underMin })
    .expect(409);

  assert.equal(lowRes.body.success, false);
});

test('4. Bidding & Idempotency: accepts valid bid, deduplicates exact replay, rejects conflicting replay', async () => {
  validBidRequestId = randomUUID();

  // Valid bid at exact minimum -> 201
  const bidRes = await api
    .post(`/api/auctions/${liveAuctionId}/bids`)
    .set('Authorization', `Bearer ${token}`)
    .send({ requestId: validBidRequestId, amount: minimumBid })
    .expect(201);

  assert.equal(bidRes.body.success, true);
  assert.equal(bidRes.body.bid.amount, minimumBid);
  assert.equal(bidRes.body.auction.currentBid, minimumBid);

  // Exact replay with same requestId & amount -> 200 alreadyProcessed
  const replayRes = await api
    .post(`/api/auctions/${liveAuctionId}/bids`)
    .set('Authorization', `Bearer ${token}`)
    .send({ requestId: validBidRequestId, amount: minimumBid })
    .expect(200);

  assert.equal(replayRes.body.success, true);
  assert.equal(replayRes.body.alreadyProcessed, true);

  // Same requestId with different amount -> 409 conflict
  const alteredAmount = (Number(minimumBid) + Number(minimumIncrement)).toFixed(2);
  const conflictRes = await api
    .post(`/api/auctions/${liveAuctionId}/bids`)
    .set('Authorization', `Bearer ${token}`)
    .send({ requestId: validBidRequestId, amount: alteredAmount })
    .expect(409);

  assert.equal(conflictRes.body.success, false);

  // Bid appears at the top of bid history
  const historyRes = await api
    .get(`/api/auctions/${liveAuctionId}/bids`)
    .expect(200);

  assert.equal(historyRes.body.success, true);
  assert.ok(historyRes.body.data.length > 0);
  assert.equal(historyRes.body.data[0].amount, minimumBid);
});
