
/*
 * BidMob - Platform Bid Increment Rules
 *
 * Sellers cannot configure these values.
 * This is the initial policy, before admin-managed
 * database policies are introduced.
 */

export const BID_POLICY_VERSION = 1;

export const DEFAULT_BID_TIERS = Object.freeze([
  { from: '0.00', increment: '20.00' },
  { from: '1000.00', increment: '50.00' },
  { from: '5000.00', increment: '100.00' },
  { from: '10000.00', increment: '250.00' },
  { from: '50000.00', increment: '500.00' },
  { from: '100000.00', increment: '1000.00' },
]);

const MAX_CENTS = 999999999999n;

function toCents(value, allowZero = false) {
  if (
    typeof value !== 'string' &&
    typeof value !== 'number'
  ) {
    throw new Error('Invalid money value.');
  }

  const text = String(value);

  if (!/^(0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(text)) {
    throw new Error('Invalid money format.');
  }

  const [whole, fraction = ''] = text.split('.');

  const amount =
    BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, '0'));

  if (
    amount > MAX_CENTS ||
    (!allowZero && amount === 0n)
  ) {
    throw new Error('Money value is out of range.');
  }

  return amount;
}

function formatMoney(cents) {
  return (
    `${cents / 100n}.` +
    String(cents % 100n).padStart(2, '0')
  );
}

export function calculateBidRule({
  startingPrice,
  currentBid = null,
  tiers = DEFAULT_BID_TIERS,
}) {
  const startCents = toCents(startingPrice);

  const currentCents =
    currentBid === null
      ? null
      : toCents(currentBid);

  const reference = currentCents ?? startCents;

  if (!Array.isArray(tiers) || tiers.length === 0) {
    throw new Error('Bid increment policy is missing.');
  }

  let matchedIncrement = null;
  let previousThreshold = null;

  for (const tier of tiers) {
    const threshold = toCents(tier.from, true);
    const increment = toCents(tier.increment);

    if (
      (previousThreshold === null && threshold !== 0n) ||
      (previousThreshold !== null &&
        threshold <= previousThreshold)
    ) {
      throw new Error('Invalid bid increment tiers.');
    }

    if (reference >= threshold) {
      matchedIncrement = increment;
    }

    previousThreshold = threshold;
  }

  if (matchedIncrement === null) {
    throw new Error('No matching bid increment.');
  }

  const minimumCents =
    currentCents === null
      ? startCents
      : currentCents + matchedIncrement;

  if (minimumCents > MAX_CENTS) {
    throw new Error('Bid amount exceeds the limit.');
  }

  return {
    policyVersion: BID_POLICY_VERSION,
    minimumIncrement: formatMoney(matchedIncrement),
    minimumBid: formatMoney(minimumCents),
  };
}
