
import { Router } from 'express';
import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/bids', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        a.id AS auction_id,
        p.title,
        c.name AS category,
        a.status AS auction_status,
        a.start_at,
        a.end_at,
        a.starting_price,
        a.current_bid,
        a.min_increment,

        my_bid.amount AS my_highest_bid,
        my_bid.created_at AS my_last_bid_at,

        ar.winning_amount,

        COALESCE(
          top_bid.bidder_id = $1,
          false
        ) AS is_leading,

        CASE
          WHEN a.status = 'cancelled'
            THEN 'cancelled'

          WHEN a.status = 'ended'
            AND ar.auction_id IS NOT NULL
            THEN CASE
              WHEN ar.winner_id = $1 THEN 'won'
              ELSE 'lost'
            END

          WHEN a.status = 'ended'
            THEN 'closing'

          WHEN a.status = 'live'
            AND a.end_at <= clock_timestamp()
            THEN 'closing'

          WHEN a.status = 'live'
            AND a.start_at > clock_timestamp()
            THEN 'scheduled'

          WHEN a.status = 'live'
            THEN CASE
              WHEN top_bid.bidder_id = $1
                THEN 'leading'
              ELSE 'outbid'
            END

          ELSE 'scheduled'
        END AS bid_status,

        (
          SELECT pi.image_url
          FROM product_images pi
          WHERE pi.product_id = p.id
          ORDER BY pi.sort_order, pi.id
          LIMIT 1
        ) AS image_url

      FROM auctions a

      JOIN products p
        ON p.id = a.product_id

      JOIN categories c
        ON c.id = p.category_id

      JOIN LATERAL (
        SELECT amount, created_at
        FROM bids
        WHERE auction_id = a.id
          AND bidder_id = $1
        ORDER BY amount DESC, created_at DESC
        LIMIT 1
      ) my_bid ON TRUE

      LEFT JOIN LATERAL (
        SELECT bidder_id
        FROM bids
        WHERE auction_id = a.id
        ORDER BY amount DESC, created_at ASC, id ASC
        LIMIT 1
      ) top_bid ON TRUE

      LEFT JOIN auction_results ar
        ON ar.auction_id = a.id

      ORDER BY my_bid.created_at DESC
      LIMIT 100`,
      [req.userId]
    );

    res.json({
      success: true,
      count: result.rows.length,
      data: result.rows
    });

  } catch (error) {
    console.error('My Bids error:', error.message);

    res.status(500).json({
      success: false,
      message: 'Unable to load your bids.'
    });
  }
});

export default router;
