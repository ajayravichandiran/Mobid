
import { Router } from 'express';
import pool from '../db.js';

const router = Router();

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/sellers/:sellerId
// Public, read-only seller storefront.
// IMPORTANT: Never SELECT * from users.
router.get('/:sellerId', async (req, res) => {
  const { sellerId } = req.params;

  if (!uuidPattern.test(sellerId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid seller ID.'
    });
  }

  try {
    // Only public profile fields.
    const profileResult = await pool.query(
      `SELECT
         id,
         name,
         created_at AS member_since
       FROM users
       WHERE id = $1`,
      [sellerId]
    );

    if (!profileResult.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Seller not found.'
      });
    }

    // Read independent data concurrently.
    const [reputationResult, listingsResult, reviewsResult] =
      await Promise.all([
        pool.query(
          `SELECT
             COUNT(*)::int AS total_reviews,
             COALESCE(
               ROUND(AVG(rating)::numeric, 1), 0
             )::float8 AS average_rating,
             COUNT(*) FILTER (
               WHERE rating = 5
             )::int AS five_star_reviews
           FROM seller_reviews
           WHERE seller_id = $1`,
          [sellerId]
        ),

        pool.query(
          `SELECT
             a.id AS auction_id,
             p.title AS product_title,
             a.end_at
           FROM auctions a
           JOIN products p
             ON p.id = a.product_id
           WHERE p.seller_id = $1
             AND a.status = 'live'
             AND a.start_at <= NOW()
             AND a.end_at > NOW()
             AND p.status = 'published'
           ORDER BY a.end_at ASC, a.id ASC
           LIMIT 24`,
          [sellerId]
        ),

        pool.query(
          `SELECT
             rating,
             comment,
             created_at
           FROM seller_reviews
           WHERE seller_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT 10`,
          [sellerId]
        )
      ]);

    return res.json({
      success: true,
      data: {
        seller: {
          ...profileResult.rows[0],
          ...reputationResult.rows[0]
        },
        active_listings: listingsResult.rows,
        recent_reviews: reviewsResult.rows
      }
    });

  } catch (error) {
    console.error('Seller storefront error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not load seller storefront.'
    });
  }
});

export default router;
