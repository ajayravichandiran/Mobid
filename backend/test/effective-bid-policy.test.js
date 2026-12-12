
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getEffectiveBidRule,
} from '../src/services/effective-bid-policy.js';

const tiers = [
  { from: '0.00', increment: '20.00' },
  { from: '1000.00', increment: '50.00' },
  { from: '5000.00', increment: '100.00' },
];

function mockDatabase(version, policyTiers = tiers) {
  return {
    async query(sql) {
      assert.match(sql, /effective_at <= clock_timestamp/);

      return {
        rows: [{
          version,
          effective_at: new Date(),
          tiers: policyTiers,
        }],
      };
    },
  };
}

test('reads version 1 minimum bid', async () => {
  const result = await getEffectiveBidRule(
    mockDatabase(1),
    {
      startingPrice: '4000.00',
      currentBid: '4500.00',
    }
  );

  assert.equal(result.minimumBid, '4550.00');
  assert.equal(result.policyVersion, 1);
});

test('uses updated increment from version 2', async () => {
  const updatedTiers = [
    { from: '0.00', increment: '30.00' },
    { from: '1000.00', increment: '75.00' },
  ];

  const result = await getEffectiveBidRule(
    mockDatabase(2, updatedTiers),
    {
      startingPrice: '4000.00',
      currentBid: '4500.00',
    }
  );

  assert.equal(result.minimumBid, '4575.00');
  assert.equal(result.policyVersion, 2);
});

test('fails when no effective policy exists', async () => {
  const db = {
    async query() {
      return { rows: [] };
    },
  };

  await assert.rejects(
    getEffectiveBidRule(db, {
      startingPrice: '1000.00',
    }),
    /No active BidMob bid policy/
  );
});
