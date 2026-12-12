
import 'dotenv/config';
import Razorpay from 'razorpay';
import pool from '../db.js';

const bidmobOrderId = process.env.BIDMOB_ORDER_ID;

if (!bidmobOrderId) {
  throw new Error('BIDMOB_ORDER_ID is required.');
}

try {
  if (
    process.env.RAZORPAY_MODE !== 'test' ||
    !process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_') ||
    !process.env.RAZORPAY_KEY_SECRET
  ) {
    throw new Error('Razorpay Test Mode credentials missing.');
  }

  const result = await pool.query(
    `SELECT
       o.status AS order_status,
       pa.status AS payment_status,
       pa.provider_order_id,
       pa.id AS attempt_id,
       pa.amount
     FROM orders o
     JOIN payment_attempts pa
       ON pa.order_id = o.id
     WHERE o.id = $1
       AND pa.provider = 'razorpay'
       AND pa.provider_order_id IS NOT NULL
     ORDER BY pa.created_at DESC
     LIMIT 1`,
    [bidmobOrderId]
  );

  if (!result.rows.length) {
    throw new Error('No linked Razorpay payment found.');
  }

  const record = result.rows[0];

  const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
  });

  // Read the original gateway order.
  const gatewayOrder = await razorpay.orders.fetch(
    record.provider_order_id
  );

  // Read payments associated with that gateway order.
  const payments = await razorpay.orders.fetchPayments(
    record.provider_order_id
  );

  const [rupees, fraction = ''] =
    String(record.amount).split('.');

  const expectedPaise =
    Number(BigInt(rupees) * 100n +
      BigInt(fraction.padEnd(2, '0')));

  const capturedPayments = (payments.items ?? []).filter(
    payment =>
      payment.order_id === record.provider_order_id &&
      payment.status === 'captured' &&
      payment.captured === true &&
      payment.currency === 'INR' &&
      payment.amount === expectedPaise
  );

  console.log('\nACER PAYMENT VERIFICATION\n');

  console.log({
    bidmobOrderStatus: record.order_status,
    bidmobPaymentStatus: record.payment_status,
    gatewayOrderStatus: gatewayOrder.status,
    gatewayOrderMatches:
      gatewayOrder.receipt === record.attempt_id &&
      gatewayOrder.amount === expectedPaise &&
      gatewayOrder.currency === 'INR',
    matchingCapturedPayments: capturedPayments.length
  });

} catch (error) {
  console.error('Verification failed:', error.message);

} finally {
  await pool.end();
}
