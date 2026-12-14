import { Router } from 'express';
import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireAdmin } from '../middleware/admin.js';

const router = Router();
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.use(requireAuth, requireAdmin);

// GET /api/admin/me — Verify admin access for UI visibility
router.get('/me', (_req, res) => {
  return res.json({ success: true, isAdmin: true });
});

// GET /api/admin/overview — Platform KPIs
router.get('/overview', async (_req, res) => {
  try {
    const [users, auctions, orders] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS total_users FROM users'),
      pool.query(`
        SELECT
          COUNT(*)::int AS total_auctions,
          COUNT(*) FILTER (WHERE status = 'live')::int AS live_auctions,
          COUNT(*) FILTER (WHERE status = 'ended')::int AS ended_auctions
        FROM auctions
      `),
      pool.query(`
        SELECT
          COUNT(*)::int AS total_orders,
          COUNT(*) FILTER (WHERE status = 'awaiting_payment')::int AS awaiting_payment,
          COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_orders,
          COUNT(*) FILTER (WHERE status = 'shipped')::int AS shipped_orders,
          COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered_orders,
          COALESCE(SUM(winning_amount) FILTER (WHERE status IN ('paid', 'shipped', 'delivered')), 0) AS gross_volume
        FROM orders
      `),
    ]);

    return res.json({
      success: true,
      data: {
        ...users.rows[0],
        ...auctions.rows[0],
        ...orders.rows[0],
      },
    });
  } catch (error) {
    console.error('Admin overview error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not load admin overview.',
    });
  }
});

// GET /api/admin/auctions — Recent auctions for moderation
router.get('/auctions', async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        a.id,
        p.title,
        a.status,
        a.starting_price,
        a.current_bid,
        COUNT(b.id)::int AS bid_count,
        a.end_at,
        u.name AS seller_name,
        u.email AS seller_email
      FROM auctions a
      JOIN products p ON p.id = a.product_id
      JOIN users u ON u.id = p.seller_id
      LEFT JOIN bids b ON b.auction_id = a.id
      GROUP BY a.id, p.title, p.created_at, u.name, u.email
      ORDER BY p.created_at DESC
      LIMIT 50
    `);

    return res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Admin auctions list error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not load auctions.',
    });
  }
});

// POST /api/admin/auctions/:id/cancel — Force-cancel a live auction
router.post('/auctions/:id/cancel', async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) {
    return res.status(400).json({ success: false, message: 'Invalid auction ID.' });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const auction = await client.query(
      'SELECT id, status FROM auctions WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!auction.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Auction not found.' });
    }
    if (auction.rows[0].status !== 'live') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        success: false,
        message: 'Only live auctions can be canceled.',
      });
    }

    await client.query(
      `UPDATE auctions
       SET status = 'cancelled'
       WHERE id = $1`,
      [id],
    );

    await client.query('COMMIT');
    return res.json({ success: true, message: 'Auction canceled.' });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Admin cancel auction error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not cancel auction.',
    });
  } finally {
    client?.release();
  }
});

// GET /api/admin/orders — Recent orders & payment status
router.get('/orders', async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        o.id,
        o.status,
        o.winning_amount,
        o.created_at,
        p.title AS product_title,
        buyer.name AS buyer_name,
        seller.name AS seller_name
      FROM orders o
      JOIN auctions a ON a.id = o.auction_id
      JOIN products p ON p.id = a.product_id
      JOIN users buyer ON buyer.id = o.buyer_id
      JOIN users seller ON seller.id = o.seller_id
      ORDER BY o.created_at DESC
      LIMIT 50
    `);

    return res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Admin orders list error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not load orders.',
    });
  }
});
// GET /api/admin/pending-products — Products awaiting inspection or seller price approval
router.get('/pending-products', async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        p.id,
        p.title,
        p.description,
        p.condition,
        p.status,
        p.expected_price,
        p.fair_price,
        p.duration_hours,
        p.scheduled_start_at,
        p.admin_note,
        p.created_at,
        c.name AS category,
        u.name AS seller_name,
        u.email AS seller_email,
        (
          SELECT pi.image_url
          FROM product_images pi
          WHERE pi.product_id = p.id
          ORDER BY pi.sort_order, pi.id
          LIMIT 1
        ) AS image_url
      FROM products p
      JOIN categories c ON c.id = p.category_id
      JOIN users u ON u.id = p.seller_id
      WHERE p.status IN ('pending_review', 'price_approval_pending')
      ORDER BY p.created_at ASC
    `);

    return res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Admin pending products error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not load pending products.',
    });
  }
});

// POST /api/admin/products/:id/propose-price — Admin inspects product, sets fair price & start time
router.post('/products/:id/propose-price', async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) {
    return res.status(400).json({ success: false, message: 'Invalid product ID.' });
  }

  const fairPrice = Number(req.body?.fairPrice);
  const startAt = req.body?.startAt;
  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 500) : null;

  const startDate = typeof startAt === 'string' ? new Date(startAt) : null;

  if (
    !Number.isFinite(fairPrice) ||
    fairPrice <= 0 ||
    fairPrice > 9999999999.99 ||
    !startDate ||
    !Number.isFinite(startDate.getTime()) ||
    startDate.getTime() < Date.now() + 5 * 60_000
  ) {
    return res.status(400).json({
      success: false,
      message: 'Provide a valid fair price and a start time at least 5 minutes in the future.',
    });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const prodRes = await client.query(
      `SELECT id, seller_id, title, status
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );

    if (!prodRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const product = prodRes.rows[0];
    if (!['pending_review', 'price_approval_pending'].includes(product.status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        success: false,
        message: 'Product is not open for verification.',
      });
    }

    await client.query(
      `UPDATE products
       SET status = 'price_approval_pending',
           fair_price = $1,
           scheduled_start_at = $2,
           admin_note = $3,
           reviewed_by = $4,
           reviewed_at = NOW()
       WHERE id = $5`,
      [fairPrice.toFixed(2), startDate.toISOString(), adminNote || null, req.userId, id],
    );

    const notifRes = await client.query(
      `INSERT INTO notifications
         (user_id, product_id, type, title, message, event_key)
       VALUES ($1, $2, 'price_review', $3, $4, $5)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id, user_id, product_id, auction_id, type, title, message, is_read, created_at`,
      [
        product.seller_id,
        product.id,
        'Fair Price Proposed !',
        `Admin verified "${product.title}" with a fair starting price of ₹${fairPrice.toFixed(2)}. Approve to list in Upcoming Auctions.`,
        `price_review:${product.id}:${Date.now()}`,
      ],
    );

    await client.query('COMMIT');

    const io = req.app.get('io');
    if (io && notifRes.rows[0]) {
      io.to(`user:${product.seller_id}`).emit('notification:new', notifRes.rows[0]);
    }

    return res.json({
      success: true,
      message: 'Fair price and start time sent to seller for approval.',
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Propose fair price error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not send fair price proposal.',
    });
  } finally {
    client?.release();
  }
});

// POST /api/admin/products/:id/reject — Reject a product listing
router.post('/products/:id/reject', async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) {
    return res.status(400).json({ success: false, message: 'Invalid product ID.' });
  }

  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 500) : null;

  try {
    const result = await pool.query(
      `UPDATE products
       SET status = 'rejected',
           admin_note = $1,
           reviewed_by = $2,
           reviewed_at = NOW()
       WHERE id = $3
         AND status IN ('pending_review', 'price_approval_pending')
       RETURNING id`,
      [adminNote || 'Rejected during admin inspection.', req.userId, id],
    );

    if (!result.rows.length) {
      return res.status(409).json({
        success: false,
        message: 'Product is not pending review.',
      });
    }

    return res.json({ success: true, message: 'Product rejected.' });
  } catch (error) {
    console.error('Reject product error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not reject product.',
    });
  }
});

export default router;