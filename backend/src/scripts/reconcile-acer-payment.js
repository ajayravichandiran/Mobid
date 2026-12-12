
import 'dotenv/config';
import Razorpay from 'razorpay';
import pool from '../db.js';

const bidmobOrderId = process.env.BIDMOB_ORDER_ID;

if (!bidmobOrderId) {
  throw new Error('BIDMOB_ORDER_ID is required.');
}

const apply = process.argv.includes('--apply');

function toPaise(value) {
  const text = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw new Error('Invalid stored amount.');
  }

  const [rupees, fraction = ''] = text.split('.');

  const amount =
    BigInt(rupees) * 100n +
    BigInt(fraction.padEnd(2, '0'));

  if (
    amount <= 0n ||
    amount > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error('Unsupported payment amount.');
  }

  return Number(amount);
}

async function main() {
  // Never allow this script to use live credentials.
  if (
    process.env.RAZORPAY_MODE !== 'test' ||
    !process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_') ||
    !process.env.RAZORPAY_KEY_SECRET
  ) {
    throw new Error('Razorpay Test Mode is required.');
  }

  // Find the existing payment attempt.
  const result = await pool.query(
    `SELECT
       o.id AS order_id,
       o.status AS order_status,
       o.winning_amount,
       o.buyer_id AS order_buyer_id,
       pa.id AS attempt_id,
       pa.buyer_id AS attempt_buyer_id,
       pa.status AS payment_status,
       pa.amount,
       pa.currency,
       pa.provider_order_id
     FROM orders o
     JOIN payment_attempts pa
       ON pa.order_id = o.id
     WHERE o.id = $1
       AND pa.provider = 'razorpay'
       AND pa.provider_order_id IS NOT NULL`,
    [bidmobOrderId]
  );

  if (result.rows.length !== 1) {
    throw new Error(
      'Expected exactly one linked Razorpay attempt.'
    );
  }

  const record = result.rows[0];
  const expectedPaise = toPaise(record.winning_amount);

  if (
    record.order_buyer_id !== record.attempt_buyer_id ||
    record.currency !== 'INR' ||
    toPaise(record.amount) !== expectedPaise
  ) {
    throw new Error('BidMob order details do not match.');
  }

  const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
  });

  // Retrieve fresh, trusted information from Razorpay.
  const gatewayOrder = await razorpay.orders.fetch(
    record.provider_order_id
  );

  const paymentCollection =
    await razorpay.orders.fetchPayments(
      record.provider_order_id
    );

  const captured = (paymentCollection.items ?? []).filter(
    payment =>
      payment.status === 'captured' &&
      payment.captured === true
  );

  if (captured.length !== 1) {
    throw new Error(
      'Expected exactly one captured gateway payment.'
    );
  }

  const payment = captured[0];

  const gatewayValid =
    gatewayOrder.id === record.provider_order_id &&
    gatewayOrder.receipt === record.attempt_id &&
    gatewayOrder.status === 'paid' &&
    gatewayOrder.currency === 'INR' &&
    gatewayOrder.amount === expectedPaise &&
    gatewayOrder.amount_paid === expectedPaise &&
    gatewayOrder.amount_due === 0;

  const paymentValid =
    typeof payment.id === 'string' &&
    payment.id.startsWith('pay_') &&
    payment.order_id === gatewayOrder.id &&
    payment.amount === expectedPaise &&
    payment.currency === 'INR' &&
    payment.amount_refunded === 0 &&
    payment.refund_status == null;

  if (!gatewayValid || !paymentValid) {
    throw new Error(
      'Gateway verification failed or payment was refunded.'
    );
  }

  console.log('\nACER RECONCILIATION VERIFICATION');
  console.log({
    bidmobOrder: record.order_status,
    bidmobPayment: record.payment_status,
    gatewayOrderPaid: gatewayValid,
    capturedPaymentValid: paymentValid,
    matchingCapturedPayments: captured.length
  });

  // Default mode: verify without changing PostgreSQL.
  if (!apply) {
    console.log('\nDRY RUN PASSED');
    console.log('No database records were changed.');
    console.log('Run with --apply to reconcile.');
    return;
  }

  let client;
  let transactionOpen = false;

  try {
    client = await pool.connect();

    await client.query('BEGIN');
    transactionOpen = true;

    // Use the same lock order as our webhook handler.
    const orderResult = await client.query(
      `SELECT id, buyer_id, status, winning_amount
       FROM orders
       WHERE id = $1
       FOR UPDATE`,
      [record.order_id]
    );

    const attemptResult = await client.query(
      `SELECT
         id, order_id, buyer_id, amount, currency,
         provider, provider_order_id,
         provider_payment_id, status
       FROM payment_attempts
       WHERE id = $1
       FOR UPDATE`,
      [record.attempt_id]
    );

    const order = orderResult.rows[0];
    const attempt = attemptResult.rows[0];

    if (!order || !attempt) {
      throw new Error('Order or payment attempt missing.');
    }

    // Safe to run again after successful reconciliation.
    if (
      order.status === 'paid' &&
      attempt.status === 'succeeded' &&
      attempt.provider_payment_id === payment.id
    ) {
      await client.query('COMMIT');
      transactionOpen = false;

      console.log('Already reconciled. No changes needed.');
      return;
    }

    if (
      order.status !== 'awaiting_payment' ||
      !['created', 'pending'].includes(attempt.status) ||
      attempt.order_id !== order.id ||
      attempt.buyer_id !== order.buyer_id ||
      attempt.provider !== 'razorpay' ||
      attempt.provider_order_id !== gatewayOrder.id ||
      attempt.currency !== 'INR' ||
      attempt.provider_payment_id !== null ||
      toPaise(attempt.amount) !== expectedPaise ||
      toPaise(order.winning_amount) !== expectedPaise
    ) {
      throw new Error('Conflicting database payment state.');
    }

    // Both payment and order change in one transaction.
    await client.query(
      `UPDATE payment_attempts
       SET status = 'succeeded',
           provider_payment_id = $2,
           verified_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [attempt.id, payment.id]
    );

    await client.query(
      `UPDATE orders
       SET status = 'paid',
           updated_at = NOW()
       WHERE id = $1`,
      [order.id]
    );

    // Record the verified reconciliation for auditing.
    await client.query(
      `INSERT INTO payment_reconciliations (
         payment_attempt_id,
         provider_order_id,
         provider_payment_id
       )
       VALUES ($1, $2, $3)`,
      [attempt.id, gatewayOrder.id, payment.id]
    );

    await client.query('COMMIT');
    transactionOpen = false;

    console.log('\nRECONCILIATION SUCCESSFUL');
    console.log('Order status: paid');
    console.log('Payment status: succeeded');

  } catch (error) {
    if (transactionOpen && client) {
      await client.query('ROLLBACK');
    }

    throw error;

  } finally {
    client?.release();
  }
}

try {
  await main();
} catch (error) {
  console.error('Reconciliation failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
