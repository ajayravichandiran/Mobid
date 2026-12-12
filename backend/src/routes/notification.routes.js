
import { Router } from 'express';
import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, auction_id, order_id, type, title,
              message, is_read, created_at
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.userId]
    );

    const unread = await pool.query(
      `SELECT COUNT(*)::integer AS count
       FROM notifications
       WHERE user_id = $1 AND is_read = FALSE`,
      [req.userId]
    );

    res.json({
      success: true,
      unreadCount: unread.rows[0].count,
      data: result.rows
    });

  } catch (error) {
    console.error('Notification error:', error.message);

    res.status(500).json({
      success: false,
      message: 'Could not load notifications.'
    });
  }
});

router.patch('/:id/read', async (req, res) => {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid notification ID.'
    });
  }

  try {
    const result = await pool.query(
      `UPDATE notifications
       SET is_read = TRUE
       WHERE id = $1 AND user_id = $2
       RETURNING id, is_read`,
      [req.params.id, req.userId]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    res.json({
      success: true,
      data: result.rows[0]
    });

  } catch (error) {
    console.error('Notification update error:', error.message);

    res.status(500).json({
      success: false,
      message: 'Could not update notification.'
    });
  }
});

export default router;
