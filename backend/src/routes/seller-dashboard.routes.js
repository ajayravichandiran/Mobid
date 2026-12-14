
import { Router } from 'express';
import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.get('/dashboard', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         a.id AS auction_id,
         p.id AS product_id,
         p.title,
         p.description,
         p.condition,
         p.status AS product_status,
         p.expected_price,
         p.fair_price,
         p.duration_hours,
         p.scheduled_start_at,
         p.admin_note,
         p.created_at AS product_created_at,
         a.status AS auction_status,
         a.starting_price,
         a.current_bid,
         a.min_increment,
         a.start_at,
         a.end_at,
         COALESCE((
           SELECT COUNT(*)::integer
           FROM bids b
           WHERE b.auction_id = a.id
         ), 0) AS bid_count,
         (
           SELECT pi.image_url
           FROM product_images pi
           WHERE pi.product_id = p.id
           ORDER BY pi.sort_order, pi.id
           LIMIT 1
         ) AS image_url,
         ar.winning_amount,
         ar.winner_id
       FROM products p
       LEFT JOIN LATERAL (
         SELECT *
         FROM auctions
         WHERE product_id = p.id
         ORDER BY start_at DESC
         LIMIT 1
       ) a ON TRUE
       LEFT JOIN auction_results ar
         ON ar.auction_id = a.id
       WHERE p.seller_id = $1
       ORDER BY COALESCE(a.start_at, p.created_at) DESC`,
      [req.userId]
    );

    const items = result.rows;
    const now = Date.now();

    const active = items.filter(a =>
      a.auction_status === 'live' &&
      new Date(a.start_at).getTime() <= now &&
      new Date(a.end_at).getTime() > now
    );

    const scheduled = items.filter(a =>
      a.auction_status === 'scheduled' ||
      (a.auction_status === 'live' && new Date(a.start_at).getTime() > now)
    );

    const pendingReview = items.filter(a =>
      ['pending_review', 'price_approval_pending'].includes(a.product_status)
    );

    const ended = items.filter(a =>
      a.auction_status === 'ended' ||
      (a.end_at && new Date(a.end_at).getTime() <= now)
    );

    const totalBids = items.reduce(
      (sum, a) => sum + Number(a.bid_count || 0),
      0
    );

    res.json({
      success: true,
      stats: {
        totalListings: items.length,
        activeAuctions: active.length,
        scheduledAuctions: scheduled.length,
        pendingReview: pendingReview.length,
        endedAuctions: ended.length,
        totalBids
      },
      data: items
    });
  } catch (error) {
    console.error('Seller dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Could not load seller dashboard.'
    });
  }
});


router.get('/auctions/:id/result', async (req, res) => {
  const { id } = req.params;

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid auction ID.'
    });
  }

  try {
    const result = await pool.query(
      `SELECT
         a.id AS auction_id,
         p.title AS product_title,
         a.status AS auction_status,
         a.starting_price,
         a.current_bid,
         a.end_at,
         ar.winning_amount,
         ar.winner_id,
         ar.closed_at,
         u.name AS winner_name,
         (
           SELECT COUNT(*)::integer
           FROM bids b
           WHERE b.auction_id = a.id
         ) AS total_bids
       FROM auctions a
       JOIN products p
         ON p.id = a.product_id
       LEFT JOIN auction_results ar
         ON ar.auction_id = a.id
       LEFT JOIN users u
         ON u.id = ar.winner_id
       WHERE a.id = $1
         AND p.seller_id = $2`,
      [id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Auction not found.'
      });
    }

    const auction = result.rows[0];

    res.json({
      success: true,
      data: {
        ...auction,
        hasWinner: auction.winner_id !== null,
        isEnded: auction.auction_status === 'ended'
      }
    });

  } catch (error) {
    console.error('Seller auction result error:', error);

    res.status(500).json({
      success: false,
      message: 'Could not load auction result.'
    });
  }
});

export default router;
