import { createHmac, timingSafeEqual } from "node:crypto";

import pool from "../db.js";

function toPaise(value) {
  const text = String(value);

  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw new Error("Invalid stored amount.");
  }

  const [rupees, fraction = ""] = text.split(".");

  const amount = BigInt(rupees) * 100n + BigInt(fraction.padEnd(2, "0"));

  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Unsupported payment amount.");
  }

  return Number(amount);
}

export async function handleRazorpayWebhook(req, res) {
  if (
    process.env.RAZORPAY_MODE !== "test" ||
    !process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") ||
    !process.env.RAZORPAY_WEBHOOK_SECRET
  ) {
    return res.status(503).json({
      success: false,
      message: "Test webhook is not configured.",
    });
  }

  const signature = req.get("x-razorpay-signature");

  console.log("Razorpay webhook diagnostics:", {
    rawBody: Buffer.isBuffer(req.body),
    signaturePresent: Boolean(signature),
    signatureFormatValid: /^[a-f0-9]{64}$/i.test(signature ?? ""),
    webhookSecretLoaded: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
  });

  if (
    !Buffer.isBuffer(req.body) ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    return res.status(401).json({
      success: false,
      message: "Invalid webhook signature.",
    });
  }

  const expected = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(req.body)
    .digest();

  const received = Buffer.from(signature, "hex");

  const signatureMatches =
    received.length === expected.length &&
    timingSafeEqual(expected, received);

  console.log("Razorpay signature check:", {
    rawBodyValid: Buffer.isBuffer(req.body),
    signatureValid: /^[a-f0-9]{64}$/i.test(signature),
    secretPresent: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
    signatureMatches,
  });

  if (!signatureMatches) {
    return res.status(401).json({
      success: false,
      message: "Invalid webhook signature.",
    });
  }

  const eventId = req.get("x-razorpay-event-id");

  if (!eventId || eventId.length > 200) {
    return res.status(400).json({
      success: false,
      message: "Missing or invalid event ID.",
    });
  }

  let event;

  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({
      success: false,
      message: "Invalid webhook payload.",
    });
  }

  // Only captured-payment events can mark orders paid.
  if (event.event !== "payment.captured") {
    return res.status(200).json({
      success: true,
      ignored: true,
    });
  }

  const payment = event.payload?.payment?.entity;

  if (
    !payment ||
    typeof payment.id !== "string" ||
    typeof payment.order_id !== "string" ||
    payment.status !== "captured" ||
    payment.currency !== "INR" ||
    !Number.isSafeInteger(payment.amount) ||
    payment.amount <= 0
  ) {
    return res.status(422).json({
      success: false,
      message: "Invalid captured-payment details.",
    });
  }

  let client;
  let transactionOpen = false;

  try {
    client = await pool.connect();

    // First find the internal order associated
    // with the trusted Razorpay order ID.
    const lookup = await client.query(
      `SELECT id, order_id
       FROM payment_attempts
       WHERE provider = 'razorpay'
         AND provider_order_id = $1`,
      [payment.order_id],
    );

    if (!lookup.rows.length) {
      return res.status(409).json({
        success: false,
        message: "Unknown gateway order.",
      });
    }

    const paymentAttemptId = lookup.rows[0].id;
    const orderId = lookup.rows[0].order_id;

    await client.query("BEGIN");
    transactionOpen = true;

    // Always lock order first, then payment attempt.
    const orderResult = await client.query(
      `SELECT id, buyer_id, seller_id, auction_id, status, winning_amount
       FROM orders
       WHERE id = $1
       FOR UPDATE`,
      [orderId],
    );

    const attemptResult = await client.query(
      `SELECT
         id, order_id, status, amount, currency,
         provider, provider_order_id, provider_payment_id
       FROM payment_attempts
       WHERE id = $1
       FOR UPDATE`,
      [paymentAttemptId],
    );

    const order = orderResult.rows[0];
    const attempt = attemptResult.rows[0];

    if (
      !order ||
      !attempt ||
      attempt.order_id !== orderId ||
      attempt.provider !== "razorpay" ||
      attempt.provider_order_id !== payment.order_id ||
      attempt.currency !== "INR" ||
      toPaise(attempt.amount) !== payment.amount ||
      toPaise(order.winning_amount) !== payment.amount
    ) {
      throw new Error("Payment order or amount mismatch.");
    }

    // Event-level duplicate protection.
    const eventInsert = await client.query(
      `INSERT INTO payment_webhook_events (
         event_id,
         event_type,
         payment_attempt_id,
         provider_payment_id
       )
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [eventId, event.event, attempt.id, payment.id],
    );

    if (!eventInsert.rows.length) {
      await client.query("COMMIT");
      transactionOpen = false;

      return res.json({
        success: true,
        duplicate: true,
      });
    }

    // Different event, same already-confirmed payment:
    // record the event without repeating the update.
    if (
      attempt.status === "succeeded" &&
      attempt.provider_payment_id === payment.id &&
      ["paid", "shipped", "delivered"].includes(order.status)
    ) {
      await client.query("COMMIT");
      transactionOpen = false;

      return res.json({
        success: true,
        alreadyPaid: true,
      });
    }

    if (
      order.status !== "awaiting_payment" ||
      !["created", "pending"].includes(attempt.status) ||
      (attempt.provider_payment_id &&
        attempt.provider_payment_id !== payment.id)
    ) {
      throw new Error("Conflicting payment state.");
    }

    // Payment and order updates are atomic.
    await client.query(
      `UPDATE payment_attempts
       SET status = 'succeeded',
           provider_payment_id = $2,
           verified_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [attempt.id, payment.id],
    );

    await client.query(
      `UPDATE orders
       SET status = 'paid',
           updated_at = NOW()
       WHERE id = $1`,
      [orderId],
    );

    const buyerNotificationResult = await client.query(
      `INSERT INTO notifications (
         user_id, auction_id, order_id, type, title, message, event_key
       )
       VALUES ($1, $2, $3, 'paid', $4, $5, $6)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id, auction_id, order_id, type, title, message, is_read, created_at`,
      [
        order.buyer_id,
        order.auction_id,
        orderId,
        "Payment confirmed! 💳",
        `Your payment of ₹${order.winning_amount} has been verified.`,
        `order:paid:buyer:${orderId}`,
      ],
    );

    const sellerNotificationResult = await client.query(
      `INSERT INTO notifications (
         user_id, auction_id, order_id, type, title, message, event_key
       )
       VALUES ($1, $2, $3, 'paid', $4, $5, $6)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id, auction_id, order_id, type, title, message, is_read, created_at`,
      [
        order.seller_id,
        order.auction_id,
        orderId,
        "Order paid! Ready to ship 📦",
        `Buyer payment of ₹${order.winning_amount} is confirmed. You can now record shipment.`,
        `order:paid:seller:${orderId}`,
      ],
    );

    const buyerNotification = buyerNotificationResult.rows[0] ?? null;
    const sellerNotification = sellerNotificationResult.rows[0] ?? null;

    await client.query("COMMIT");
    transactionOpen = false;

    return res.json({
      success: true,
      paymentConfirmed: true,
    });
  } catch (error) {
    if (transactionOpen && client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Webhook rollback failed:", rollbackError);
      }
    }

    console.error("Razorpay webhook processing failed:", error);

    return res.status(503).json({
      success: false,
      message: "Payment requires reconciliation.",
    });
  } finally {
    client?.release();
  }
}
