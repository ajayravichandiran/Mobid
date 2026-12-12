
import jwt from 'jsonwebtoken';
import pool from '../db.js';

export async function requireAuth(req, res, next) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer (.+)$/i);

  if (!match) {
    return res.status(401).json({
      success: false,
      message: 'Please log in first.'
    });
  }

  let payload;

  try {
    payload = jwt.verify(
      match[1],
      process.env.JWT_SECRET,
      {
        algorithms: ['HS256'],
        issuer: 'bidmob'
      }
    );
  } catch {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired login session.'
    });
  }

  if (
    !payload ||
    typeof payload === 'string' ||
    typeof payload.sub !== 'string'
  ) {
    return res.status(401).json({
      success: false,
      message: 'Invalid authentication token.'
    });
  }

  try {
    const result = await pool.query(
      'SELECT id FROM users WHERE id = $1',
      [payload.sub]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        message: 'User account not found.'
      });
    }

    req.userId = result.rows[0].id;
    next();

  } catch (error) {
    console.error('Authentication error:', error.message);

    res.status(500).json({
      success: false,
      message: 'Authentication failed.'
    });
  }
}
