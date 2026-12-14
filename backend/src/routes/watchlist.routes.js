
import { Router } from 'express';
import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/watchlist/me
// Returns only the signed-in user's saved auctions.
router.get('/me', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         w.auction_id,
         w.saved_at,
         p.title AS product_title,
         a.status,
         a.start_at,
         (a.status = 'scheduled' AND a.start_at > NOW()) AS is_upcoming,
         a.end_at,
         (
           a.status = 'live'
           AND a.end_at > NOW()
         ) AS is_live
       FROM auction_watchlist w
       JOIN auctions a ON a.id = w.auction_id
       JOIN products p ON p.id = a.product_id
       WHERE w.user_id = $1
       ORDER BY a.end_at ASC, w.saved_at DESC
       LIMIT 100`,
      [req.userId]
    );

    return res.json({
      success: true,
      count: result.rows.length,
      data: result.rows
    });

  } catch (error) {
    console.error('Watchlist load error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not load watchlist.'
    });
  }
});

// GET /api/watchlist/:auctionId/status
router.get('/:auctionId/status', async (req, res) => {
  const { auctionId } = req.params;

  if (!uuidPattern.test(auctionId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid auction ID.'
    });
  }

  try {
    const result = await pool.query(
      `SELECT EXISTS (
         SELECT 1
         FROM auction_watchlist
         WHERE user_id = $1 AND auction_id = $2
       ) AS saved`,
      [req.userId, auctionId]
    );

    return res.json({
      success: true,
      saved: result.rows[0].saved
    });

  } catch (error) {
    console.error('Watch status error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not check watchlist.'
    });
  }
});

// POST /api/watchlist/:auctionId
// Only live auctions can be newly saved.
router.post('/:auctionId', async (req, res) => {
  const { auctionId } = req.params;

  if (!uuidPattern.test(auctionId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid auction ID.'
    });
  }

  try {
    const result = await pool.query(
      `INSERT INTO auction_watchlist (
         user_id, auction_id
       )
       SELECT $1, a.id
       FROM auctions a
       WHERE a.id = $2
         AND a.status IN ('scheduled', 'live')
         AND a.end_at > NOW()
       ON CONFLICT (user_id, auction_id) DO NOTHING
       RETURNING auction_id, saved_at`,
      [req.userId, auctionId]
    );

    if (result.rows.length) {
      return res.status(201).json({
        success: true,
        saved: true,
        alreadySaved: false
      });
    }

    const existing = await pool.query(
      `SELECT 1
       FROM auction_watchlist
       WHERE user_id = $1 AND auction_id = $2`,
      [req.userId, auctionId]
    );

    if (existing.rows.length) {
      return res.json({
        success: true,
        saved: true,
        alreadySaved: true
      });
    }

    return res.status(409).json({
      success: false,
      message: 'Only live or upcoming auctions can be saved.'
    });

  } catch (error) {
    console.error('Save auction error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not save auction.'
    });
  }
});

// DELETE /api/watchlist/:auctionId
// Unsave an auction. Safe to repeat.
router.delete('/:auctionId', async (req, res) => {
  const { auctionId } = req.params;

  if (!uuidPattern.test(auctionId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid auction ID.'
    });
  }

  try {
    const result = await pool.query(
      `DELETE FROM auction_watchlist
       WHERE user_id = $1 AND auction_id = $2`,
      [req.userId, auctionId]
    );

    return res.json({
      success: true,
      saved: false,
      removed: result.rowCount > 0
    });

  } catch (error) {
    console.error('Remove watchlist error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not remove auction.'
    });
  }
});

export default router;
