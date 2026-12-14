import pool from '../db.js';

export async function requireAdmin(req, res, next) {
  try {
    const result = await pool.query(
      'SELECT 1 FROM bid_increment_policy_admins WHERE user_id = $1',
      [req.userId],
    );
    if (!result.rows.length) {
      return res.status(403).json({
        success: false,
        message: 'Admin access required.',
      });
    }
    return next();
  } catch (error) {
    console.error('Admin authorization error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not verify admin access.',
    });
  }
}