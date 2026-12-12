
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateBidRule,
} from '../src/services/bid-increment-policy.js';

test('first bid uses starting price', () => {
  const result = calculateBidRule({
    startingPrice: '4000.00',
    currentBid: null,
  });

  assert.equal(result.minimumBid, '4000.00');
});

test('below 1000 uses 20 increment', () => {
  const result = calculateBidRule({
    startingPrice: '500.00',
    currentBid: '600.00',
  });

  assert.equal(result.minimumBid, '620.00');
});

test('4500 uses 50 increment', () => {
  const result = calculateBidRule({
    startingPrice: '4000.00',
    currentBid: '4500.00',
  });

  assert.equal(result.minimumBid, '4550.00');
});

test('5000 uses 100 increment', () => {
  const result = calculateBidRule({
    startingPrice: '4000.00',
    currentBid: '5000.00',
  });

  assert.equal(result.minimumBid, '5100.00');
});

test('25000 uses 250 increment', () => {
  const result = calculateBidRule({
    startingPrice: '20000.00',
    currentBid: '25000.00',
  });

  assert.equal(result.minimumBid, '25250.00');
});

test('150000 uses 1000 increment', () => {
  const result = calculateBidRule({
    startingPrice: '100000.00',
    currentBid: '150000.00',
  });

  assert.equal(result.minimumBid, '151000.00');
});

test('rejects invalid policy tiers', () => {
  assert.throws(() =>
    calculateBidRule({
      startingPrice: '500.00',
      tiers: [
        { from: '1000.00', increment: '50.00' },
      ],
    })
  );
});

test('supports updated policy tiers', () => {
  const result = calculateBidRule({
    startingPrice: '500.00',
    currentBid: '600.00',
    tiers: [
      { from: '0.00', increment: '30.00' },
      { from: '1000.00', increment: '60.00' },
    ],
  });

  assert.equal(result.minimumBid, '630.00');
});
