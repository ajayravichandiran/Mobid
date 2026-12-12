
import {
  calculateBidRule,
} from './bid-increment-policy.js';

/**
 * Loads the currently effective policy from PostgreSQL.
 *
 * db may be the pool or a transaction client.
 * Future policies are excluded until their activation time.
 */
export async function getEffectiveBidRule(
  db,
  { startingPrice, currentBid = null }
) {
  const result = await db.query(
    `SELECT version, effective_at, tiers
     FROM bid_increment_policy_versions
     WHERE effective_at <= clock_timestamp()
     ORDER BY effective_at DESC, version DESC
     LIMIT 1`
  );

  if (!result.rows.length) {
    throw new Error('No active BidMob bid policy.');
  }

  const policy = result.rows[0];

  if (
    !Number.isSafeInteger(policy.version) ||
    policy.version < 1
  ) {
    throw new Error('Invalid bid policy version.');
  }

  const rule = calculateBidRule({
    startingPrice,
    currentBid,
    tiers: policy.tiers,
  });

  return {
    minimumBid: rule.minimumBid,
    minimumIncrement: rule.minimumIncrement,
    policyVersion: policy.version,
    effectiveAt: policy.effective_at,
  };
}