import Razorpay from 'razorpay';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';

import pool from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const prepareLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 6,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many payment requests. Try again shortly.'
  }
});

const paymentSelect = `
  SELECT
    pa.id,
    pa.order_id,
    pa.amount,
    pa.currency,
    pa.provider,
    pa.status,
    pa.created_at,
    pa.updated_at,
    pa.verified_at,
    o.status AS order_status,
    p.title AS product_title
  FROM payment_attempts pa
  JOIN orders o
    ON o.id = pa.order_id
  JOIN auctions a
    ON a.id = o.auction_id
  JOIN products p
    ON p.id = a.product_id
`;

// GET /api/payments/me
// Buyer or seller can view payments for their own orders.
router.get('/me', async (req, res) => {
  try {
    const result = await pool.query(
      `${paymentSelect}
       WHERE o.buyer_id = $1
          OR o.seller_id = $1
       ORDER BY pa.created_at DESC
       LIMIT 100`,
      [req.userId]
    );

    return res.json({
      success: true,
      count: result.rows.length,
      data: result.rows
    });

  } catch (error) {
    console.error('Payment history error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not load payment history.'
    });
  }
});

// GET /api/payments/orders/:orderId
// Only the buyer or seller of the order has access.
router.get('/orders/:orderId', async (req, res) => {
  const { orderId } = req.params;

  if (!uuidPattern.test(orderId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid order ID.'
    });
  }

  try {
    const orderResult = await pool.query(
      `SELECT id, status, winning_amount
       FROM orders
       WHERE id = $1
         AND (buyer_id = $2 OR seller_id = $2)`,
      [orderId, req.userId]
    );

    if (!orderResult.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Order not found.'
      });
    }

    const payments = await pool.query(
      `${paymentSelect}
       WHERE pa.order_id = $1
       ORDER BY pa.created_at DESC`,
      [orderId]
    );

    return res.json({
      success: true,
      order: orderResult.rows[0],
      data: payments.rows
    });

  } catch (error) {
    console.error('Order payments error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not load order payments.'
    });
  }
});

// POST /api/payments/orders/:orderId/prepare
// Creates a payment record; DOES NOT process payment.
router.post(
  '/orders/:orderId/prepare',
  prepareLimiter,
  async (req, res) => {

    const { orderId } = req.params;
    const requestId = req.body?.requestId;

    if (!uuidPattern.test(orderId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID.'
      });
    }

    if (
      typeof requestId !== 'string' ||
      !uuidPattern.test(requestId)
    ) {
      return res.status(400).json({
        success: false,
        message: 'A valid request ID is required.'
      });
    }

    let client;
    let transactionOpen = false;

    try {
      client = await pool.connect();

      await client.query('BEGIN');
      transactionOpen = true;

      const rollbackAndReply = async (status, message) => {
        await client.query('ROLLBACK');
        transactionOpen = false;

        return res.status(status).json({
          success: false,
          message
        });
      };

      // Lock this order while checking payment eligibility.
      const orderResult = await client.query(
        `SELECT
           id,
           buyer_id,
           winning_amount,
           status
         FROM orders
         WHERE id = $1
           AND buyer_id = $2
         FOR UPDATE`,
        [orderId, req.userId]
      );

      if (!orderResult.rows.length) {
        return await rollbackAndReply(
          404,
          'Order not found.'
        );
      }

      const order = orderResult.rows[0];

      // Check whether this request ID was used before.
      const previousResult = await client.query(
        `SELECT
           id, order_id, amount, currency,
           status, created_at
         FROM payment_attempts
         WHERE buyer_id = $1
           AND request_id = $2
         LIMIT 1`,
        [req.userId, requestId]
      );

      if (previousResult.rows.length) {
        const previous = previousResult.rows[0];

        if (previous.order_id !== orderId) {
          return await rollbackAndReply(
            409,
            'Request ID was used for another order.'
          );
        }

        await client.query('COMMIT');
        transactionOpen = false;

        return res.json({
          success: true,
          alreadyPrepared: true,
          checkoutReady: true,
          payment: previous,
          message: 'Existing payment attempt returned.'
        });
      }

      // No new payments may start for a paid or
      // otherwise ineligible order.
      if (order.status !== 'awaiting_payment') {
        return await rollbackAndReply(
          409,
          'This order is not awaiting payment.'
        );
      }

      // Only one open payment attempt per order.
      const openResult = await client.query(
        `SELECT
           id, order_id, amount, currency,
           status, created_at
         FROM payment_attempts
         WHERE order_id = $1
           AND status IN ('created', 'pending')
         ORDER BY created_at DESC
         LIMIT 1`,
        [orderId]
      );

      if (openResult.rows.length) {
        await client.query('COMMIT');
        transactionOpen = false;

        return res.json({
          success: true,
          alreadyPrepared: true,
          checkoutReady: false,
          payment: openResult.rows[0],
          message: 'An open payment attempt already exists.'
        });
      }

      // Price is taken from the database,
      // never from the browser request.
      const insertResult = await client.query(
        `INSERT INTO payment_attempts (
           order_id,
           buyer_id,
           request_id,
           amount,
           currency,
           status
         )
         VALUES ($1, $2, $3, $4, 'INR', 'created')
         RETURNING
           id, order_id, amount,
           currency, status, created_at`,
        [
          orderId,
          req.userId,
          requestId,
          order.winning_amount
        ]
      );

      await client.query('COMMIT');
      transactionOpen = false;

      return res.status(201).json({
        success: true,
        alreadyPrepared: false,
        checkoutReady: false,
        payment: insertResult.rows[0],
        message: 'Payment attempt prepared. Gateway is not connected yet.'
      });

    } catch (error) {
      if (transactionOpen && client) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          console.error('Payment rollback error:', rollbackError);
        }
      }

      console.error('Prepare payment error:', error);

      if (error.code === '23505') {
        return res.status(409).json({
          success: false,
          message: 'Conflicting payment request. Reload payment history.'
        });
      }

      return res.status(500).json({
        success: false,
        message: 'Could not prepare payment.'
      });

    } finally {
      client?.release();
    }
  }
);


function rupeesToPaise(value) {
  const text = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw new Error('Invalid payment amount.');
  }

  const [rupees, decimals = ''] = text.split('.');
  const paise =
    Number(rupees) * 100 +
    Number(decimals.padEnd(2, '0'));

  if (!Number.isSafeInteger(paise) || paise < 100) {
    throw new Error('Payment amount is not supported.');
  }

  return paise;
}

// POST /api/payments/orders/:orderId/gateway-order
router.post(
  '/orders/:orderId/gateway-order',
  prepareLimiter,
  async (req, res) => {
    const { orderId } = req.params;

    if (!uuidPattern.test(orderId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID.'
      });
    }

    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (
      process.env.RAZORPAY_MODE !== 'test' ||
      !keyId?.startsWith('rzp_test_') ||
      !keySecret
    ) {
      return res.status(503).json({
        success: false,
        message: 'Test gateway is not configured.'
      });
    }

    const razorpay = new Razorpay({
      key_id: keyId,
      key_secret: keySecret
    });

    let client;
    let transactionOpen = false;

    try {
      client = await pool.connect();

      await client.query('BEGIN');
      transactionOpen = true;

      // Lock the order to serialize checkout preparation.
      const orderResult = await client.query(
        `SELECT id, buyer_id, winning_amount, status
         FROM orders
         WHERE id = $1
           AND buyer_id = $2
         FOR UPDATE`,
        [orderId, req.userId]
      );

      if (!orderResult.rows.length) {
        await client.query('ROLLBACK');
        transactionOpen = false;

        return res.status(404).json({
          success: false,
          message: 'Order not found.'
        });
      }

      const order = orderResult.rows[0];

      if (order.status !== 'awaiting_payment') {
        await client.query('ROLLBACK');
        transactionOpen = false;

        return res.status(409).json({
          success: false,
          message: 'Order is not awaiting payment.'
        });
      }

      // Reuse the open payment attempt prepared earlier.
      const attemptResult = await client.query(
        `SELECT
           id, amount, currency, status,
           provider, provider_order_id
         FROM payment_attempts
         WHERE order_id = $1
           AND buyer_id = $2
           AND status IN ('created', 'pending')
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [orderId, req.userId]
      );

      if (!attemptResult.rows.length) {
        await client.query('ROLLBACK');
        transactionOpen = false;

        return res.status(409).json({
          success: false,
          message: 'Prepare a payment attempt first.'
        });
      }

      const attempt = attemptResult.rows[0];

      if (
        attempt.currency !== 'INR' ||
        attempt.amount !== order.winning_amount
      ) {
        throw new Error('Payment amount mismatch.');
      }

      if (
        attempt.provider &&
        attempt.provider !== 'razorpay'
      ) {
        throw new Error('Different gateway already assigned.');
      }

      const amountPaise = rupeesToPaise(attempt.amount);

      let gatewayOrderId = attempt.provider_order_id;
      let reused = Boolean(gatewayOrderId);

      if (!gatewayOrderId) {
        // Recover a Razorpay order if the earlier request
        // succeeded remotely but DB persistence failed.
        const existing = await razorpay.orders.all({
          receipt: attempt.id,
          count: 10
        });

        const matches = (existing.items ?? []).filter(
          item => item.receipt === attempt.id
        );

        if (matches.length > 1) {
          throw new Error('Multiple gateway orders require review.');
        }

        let gatewayOrder = matches[0];

        if (gatewayOrder) {
          reused = true;
        } else {
          gatewayOrder = await razorpay.orders.create({
            amount: amountPaise,
            currency: 'INR',
            receipt: attempt.id,
            partial_payment: false,
            notes: {
              bidmob_order_id: orderId
            }
          });
        }

        // Never persist a mismatched or paid gateway order.
        if (
          gatewayOrder.receipt !== attempt.id ||
          gatewayOrder.amount !== amountPaise ||
          gatewayOrder.currency !== 'INR' ||
          gatewayOrder.status !== 'created'
        ) {
          throw new Error(
            'Gateway order needs manual reconciliation.'
          );
        }

        gatewayOrderId = gatewayOrder.id;

        await client.query(
          `UPDATE payment_attempts
           SET provider = 'razorpay',
               provider_order_id = $2,
               updated_at = NOW()
           WHERE id = $1`,
          [attempt.id, gatewayOrderId]
        );
      }

      await client.query('COMMIT');
      transactionOpen = false;

      return res.json({
        success: true,
        reused,
        checkoutReady: true,
        paymentAttemptId: attempt.id,
        gatewayOrderId,
        amountPaise,
        currency: 'INR',
        paymentStatus: attempt.status,
        orderStatus: order.status,
        keyId
      });

    } catch (error) {
      if (transactionOpen && client) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          console.error('Gateway rollback failed:', rollbackError);
        }
      }

      console.error('Gateway order error:', error);

      return res.status(502).json({
        success: false,
        message:
          'Could not create or recover the test gateway order.'
      });

    } finally {
      client?.release();
    }
  }
);


export default router;
