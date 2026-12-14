import { Router } from 'express';
import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
const MAX_CENTS = 999999999999n;
const moneyPattern = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;

function cents(value, allowZero = false) {
  if (typeof value !== 'string' || !moneyPattern.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return amount <= MAX_CENTS && (allowZero || amount > 0n) ? amount : null;
}

function validTiers(tiers) {
  if (!Array.isArray(tiers) || tiers.length < 1 || tiers.length > 20) return false;
  let previous = null;
  for (const tier of tiers) {
    if (!tier || typeof tier !== 'object' || Array.isArray(tier) ||
        Object.keys(tier).sort().join(',') !== 'from,increment') return false;
    const from = cents(tier.from, true);
    const increment = cents(tier.increment);
    if (from === null || increment === null ||
        (previous === null && from !== 0n) ||
        (previous !== null && from <= previous)) return false;
    previous = from;
  }
  return true;
}

function parseUtcDate(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) {
    return null;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const normalized = value.includes('.') ? value : value.replace('Z', '.000Z');
  return date.toISOString() === normalized ? date : null;
}

router.use(requireAuth);
router.use(async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT 1 FROM bid_increment_policy_admins WHERE user_id = $1',
      [req.userId],
    );
    if (!result.rows.length) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    next();
  } catch (error) {
    console.error('Bid policy admin authorization error:', error.message);
    res.status(500).json({ success: false, message: 'Could not verify admin access.' });
  }
});

router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT version, effective_at, tiers, reason, created_by, created_at
       FROM bid_increment_policy_versions
       ORDER BY version DESC
       LIMIT 100`,
    );
    const current = await pool.query(
      `SELECT version
       FROM bid_increment_policy_versions
       WHERE effective_at <= NOW()
       ORDER BY effective_at DESC, version DESC
       LIMIT 1`,
    );
    res.json({
      success: true,
      effectiveVersion: current.rows[0]?.version ?? null,
      data: result.rows,
    });
  } catch (error) {
    console.error('List bid policies error:', error.message);
    res.status(500).json({ success: false, message: 'Could not load bid policies.' });
  }
});

router.post('/', async (req, res) => {
  const { effectiveAt, reason, tiers } = req.body ?? {};
  const effective = parseUtcDate(effectiveAt);

  if (!effective || typeof reason !== 'string' ||
      reason.trim().length < 10 || reason.trim().length > 500 ||
      !validTiers(tiers)) {
    return res.status(400).json({
      success: false,
      message: 'Provide a future UTC effectiveAt, 10-500 character reason, and valid ordered price tiers.',
    });
  }

  let client;
  let transactionOpen = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    // Serialize policy version allocation across admin requests.
    await client.query('SELECT pg_advisory_xact_lock(40, 7)');

    // Check authorization again inside the write transaction.
    const admin = await client.query(
      'SELECT 1 FROM bid_increment_policy_admins WHERE user_id = $1',
      [req.userId],
    );
    if (!admin.rows.length) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }

    const existing = await client.query(
      `SELECT version, effective_at
       FROM bid_increment_policy_versions
       ORDER BY version DESC LIMIT 1`,
    );
    const latest = existing.rows[0];
    const clock = await client.query('SELECT clock_timestamp() AS now');
    const atLeastTenMinutesFromNow = clock.rows[0].now.getTime() + 10 * 60_000;

    if (!latest || effective.getTime() < atLeastTenMinutesFromNow ||
        effective.getTime() <= new Date(latest.effective_at).getTime()) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({
        success: false,
        message: 'Schedule after the latest policy and at least 10 minutes in the future. Version 1 must exist.',
      });
    }

    const nextVersion = latest.version + 1;
    const created = await client.query(
      `INSERT INTO bid_increment_policy_versions
         (version, effective_at, tiers, reason, created_by)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       RETURNING version, effective_at, tiers, reason, created_by, created_at`,
      [nextVersion, effective.toISOString(), JSON.stringify(tiers), reason.trim(), req.userId],
    );
    await client.query('COMMIT');
    transactionOpen = false;
    return res.status(201).json({ success: true, data: created.rows[0] });
  } catch (error) {
    if (client && transactionOpen) await client.query('ROLLBACK').catch(() => {});
    console.error('Create bid policy error:', error.message);
    return res.status(500).json({ success: false, message: 'Could not schedule bid policy.' });
  } finally {
    client?.release();
  }
});

router.delete('/:version', async (req, res) => {
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version <= 1) {
    return res.status(400).json({
      success: false,
      message: 'Only scheduled policy versions greater than 1 can be canceled.',
    });
  }

  let client;
  let transactionOpen = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query('SELECT pg_advisory_xact_lock(40, 7)');

    const admin = await client.query(
      'SELECT 1 FROM bid_increment_policy_admins WHERE user_id = $1',
      [req.userId],
    );
    if (!admin.rows.length) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }

    const target = await client.query(
      `SELECT version, effective_at, (effective_at > clock_timestamp()) AS is_future
       FROM bid_increment_policy_versions
       WHERE version = $1`,
      [version],
    );

    if (!target.rows.length) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(404).json({ success: false, message: 'Policy version not found.' });
    }

    if (!target.rows[0].is_future) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({
        success: false,
        message: 'Cannot cancel a policy version that is already active or in the past.',
      });
    }

    await client.query(
      'DELETE FROM bid_increment_policy_versions WHERE version = $1',
      [version],
    );

    await client.query('COMMIT');
    transactionOpen = false;
    return res.json({ success: true, message: `Policy version ${version} canceled.` });
  } catch (error) {
    if (client && transactionOpen) await client.query('ROLLBACK').catch(() => {});
    console.error('Cancel bid policy error:', error.message);
    return res.status(500).json({ success: false, message: 'Could not cancel bid policy.' });
  } finally {
    client?.release();
  }
});

export default router;
