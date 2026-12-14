import { Router } from "express";
import pool from "../db.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Shared, explicit fields returned to authorized users
const orderSelect = `
  SELECT
    o.id,
    o.auction_id,
    o.buyer_id,
    o.seller_id,
    o.winning_amount,
    o.status,
    o.created_at,
    o.updated_at,
    os.carrier,
os.tracking_number,
os.shipped_at,
os.delivered_at,
    p.title AS product_title,
    a.end_at AS auction_ended_at,
    buyer.name AS buyer_name,

sr.id AS review_id,
sr.rating AS seller_review_rating,
sr.comment AS seller_review_comment,
sr.created_at AS seller_reviewed_at,
osa.full_name AS shipping_full_name,
    osa.phone AS shipping_phone,
    osa.address_line1 AS shipping_address_line1,
    osa.address_line2 AS shipping_address_line2,
    osa.city AS shipping_city,
    osa.state AS shipping_state,
    osa.postal_code AS shipping_postal_code,
    osa.country AS shipping_country,
    seller.name AS seller_name
  FROM orders o
  JOIN auctions a
    ON a.id = o.auction_id
  JOIN products p
    ON p.id = a.product_id
  JOIN users buyer
    ON buyer.id = o.buyer_id
  JOIN users seller
    ON seller.id = o.seller_id
  LEFT JOIN order_shipments os
    ON os.order_id = o.id
  LEFT JOIN seller_reviews sr
  ON sr.order_id = o.id
  LEFT JOIN order_shipping_addresses osa
    ON osa.order_id = o.id
`;

// GET /api/orders/me/purchases
router.get("/me/purchases", async (req, res) => {
  try {
    const result = await pool.query(
      `${orderSelect}
       WHERE o.buyer_id = $1
       ORDER BY o.created_at DESC
       LIMIT 100`,
      [req.userId],
    );

    res.json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("Buyer orders error:", error);

    res.status(500).json({
      success: false,
      message: "Could not load your purchases.",
    });
  }
});

// GET /api/orders/me/sales
router.get("/me/sales", async (req, res) => {
  try {
    const result = await pool.query(
      `${orderSelect}
       WHERE o.seller_id = $1
       ORDER BY o.created_at DESC
       LIMIT 100`,
      [req.userId],
    );

    res.json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("Seller orders error:", error);

    res.status(500).json({
      success: false,
      message: "Could not load your sales.",
    });
  }
});

// GET /api/orders/:id
router.get("/:id", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid order ID.",
    });
  }

  try {
    const result = await pool.query(
      `${orderSelect}
       WHERE o.id = $1
         AND (
           o.buyer_id = $2
           OR o.seller_id = $2
         )`,
      [id, req.userId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Order not found.",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    console.error("Order details error:", error);

    res.status(500).json({
      success: false,
      message: "Could not load order details.",
    });
  }
});
// PUT /api/orders/:id/shipping-address
// Only the buyer can set or update the delivery address before shipment.
router.put("/:id/shipping-address", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({ success: false, message: "Invalid order ID." });
  }

  const clean = (v) => (typeof v === "string" ? v.trim() : "");
  const fullName = clean(req.body?.fullName);
  const phone = clean(req.body?.phone);
  const addressLine1 = clean(req.body?.addressLine1);
  const addressLine2 = clean(req.body?.addressLine2);
  const city = clean(req.body?.city);
  const state = clean(req.body?.state);
  const postalCode = clean(req.body?.postalCode);
  const country = clean(req.body?.country) || "India";

  if (
    fullName.length < 2 || fullName.length > 100 ||
    !/^[0-9+\-\s]{10,15}$/.test(phone) ||
    addressLine1.length < 5 || addressLine1.length > 200 ||
    addressLine2.length > 200 ||
    city.length < 2 || city.length > 80 ||
    state.length < 2 || state.length > 80 ||
    !/^[A-Za-z0-9 -]{4,12}$/.test(postalCode) ||
    country.length < 2 || country.length > 60
  ) {
    return res.status(400).json({
      success: false,
      message: "Please enter a valid delivery address and phone number.",
    });
  }

  return fulfillmentTransaction(req, res, async (client) => {
    const orderResult = await client.query(
      `SELECT id, status
       FROM orders
       WHERE id = $1 AND buyer_id = $2
       FOR UPDATE`,
      [id, req.userId],
    );

    if (!orderResult.rows.length) {
      return fulfillmentError(404, "Order not found.");
    }

    const order = orderResult.rows[0];
    if (!["awaiting_payment", "paid"].includes(order.status)) {
      return fulfillmentError(
        409,
        "Shipping address cannot be changed after shipment.",
      );
    }

    const saved = await client.query(
      `INSERT INTO order_shipping_addresses (
         order_id, full_name, phone, address_line1, address_line2,
         city, state, postal_code, country
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (order_id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         phone = EXCLUDED.phone,
         address_line1 = EXCLUDED.address_line1,
         address_line2 = EXCLUDED.address_line2,
         city = EXCLUDED.city,
         state = EXCLUDED.state,
         postal_code = EXCLUDED.postal_code,
         country = EXCLUDED.country,
         updated_at = NOW()
       RETURNING *`,
      [id, fullName, phone, addressLine1, addressLine2, city, state, postalCode, country],
    );

    return {
      httpStatus: 200,
      body: {
        success: true,
        message: "Shipping address saved.",
        address: saved.rows[0],
      },
    };
  });
});

/*
 * STEP 33: Order Fulfillment
 *
 * The existing router.use(requireAuth) protects
 * both endpoints below.
 */

// Safely run a multi-query database transaction.

async function fulfillmentTransaction(req, res, work) {
  let client;
  let started = false;

  try {
    client = await pool.connect();

    await client.query("BEGIN");
    started = true;

    const result = await work(client);
    const committed = result.commit !== false;

    if (committed) {
      await client.query("COMMIT");
    } else {
      await client.query("ROLLBACK");
    }

    started = false;

    // Send private alerts only after successful COMMIT.
    if (committed && result.notification && result.recipientId) {
      try {
        const io = req.app.get("io");

        io?.to(`user:${result.recipientId}`).emit(
          "notification:new",
          result.notification,
        );

        io?.to(`user:${result.recipientId}`).emit("order:updated", {
          orderId: result.orderId,
          status: result.orderStatus,
        });
      } catch (socketError) {
        console.error("Order notification emission:", socketError);
      }
    }

    return res.status(result.httpStatus ?? 200).json(result.body);
  } catch (error) {
    if (started && client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Fulfillment rollback:", rollbackError);
      }
    }

    console.error("Fulfillment error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not update order fulfillment.",
    });
  } finally {
    client?.release();
  }
}

function fulfillmentError(status, message) {
  return {
    commit: false,
    httpStatus: status,
    body: {
      success: false,
      message,
    },
  };
}

// POST /api/orders/:id/ship
// Only the seller can record shipment of a paid order.
router.post("/:id/ship", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid order ID.",
    });
  }

  const carrier =
    typeof req.body?.carrier === "string" ? req.body.carrier.trim() : "";

  const trackingNumber =
    typeof req.body?.trackingNumber === "string"
      ? req.body.trackingNumber.trim().toUpperCase()
      : "";

  if (carrier.length < 2 || carrier.length > 60) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid courier name.",
    });
  }

  if (!/^[A-Z0-9-]{5,60}$/.test(trackingNumber)) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid tracking number.",
    });
  }

  return fulfillmentTransaction(req, res, async (client) => {
    const orderResult = await client.query(
      `SELECT id, status, buyer_id, auction_id
        FROM orders
       WHERE id = $1
         AND seller_id = $2
       FOR UPDATE`,
      [id, req.userId],
    );

    if (!orderResult.rows.length) {
      return fulfillmentError(404, "Order not found.");
    }

    const order = orderResult.rows[0];

    // Repeated requests must not create new shipments.
    if (order.status === "shipped") {
      const existing = await client.query(
        `SELECT *
         FROM order_shipments
         WHERE order_id = $1`,
        [id],
      );

      const shipment = existing.rows[0];

      if (
        shipment &&
        shipment.carrier === carrier &&
        shipment.tracking_number === trackingNumber
      ) {
        return {
          commit: false,
          httpStatus: 200,
          body: {
            success: true,
            alreadyProcessed: true,
            orderStatus: "shipped",
            shipment,
          },
        };
      }

      return fulfillmentError(
        409,
        "Shipment already recorded with different details.",
      );
    }

    if (order.status !== "paid") {
      return fulfillmentError(409, "Only paid orders can be shipped.");
    }

    // Require a verified successful payment record.
    const paymentResult = await client.query(
      `SELECT id
       FROM payment_attempts
       WHERE order_id = $1
         AND status = 'succeeded'
         AND verified_at IS NOT NULL
         AND provider_payment_id IS NOT NULL
       LIMIT 1`,
      [id],
    );

    if (!paymentResult.rows.length) {
      return fulfillmentError(
        409,
        "Verified payment is required before shipping.",
      );
    }

    const addressResult = await client.query(
      `SELECT order_id FROM order_shipping_addresses WHERE order_id = $1`,
      [id],
    );

    if (!addressResult.rows.length) {
      return fulfillmentError(
        409,
        "Buyer must provide a shipping address before shipping.",
      );
    }

    const shipmentResult = await client.query(
      `INSERT INTO order_shipments (
         order_id,
         carrier,
         tracking_number
       )
       VALUES ($1, $2, $3)
       RETURNING *`,
      [id, carrier, trackingNumber],
    );

    await client.query(
      `UPDATE orders
       SET status = 'shipped',
           updated_at = NOW()
       WHERE id = $1`,
      [id],
    );

    await client.query(
      `INSERT INTO order_fulfillment_events (
         order_id, actor_id, event_type
       )
       VALUES ($1, $2, 'shipped')`,
      [id, req.userId],
    );

    const notificationResult = await client.query(
      `INSERT INTO notifications (
     user_id, auction_id, order_id,
     type, title, message, event_key
   )
   VALUES ($1, $2, $3, 'shipped', $4, $5, $6)
   ON CONFLICT (event_key) DO NOTHING
   RETURNING
     id, auction_id, order_id,
     type, title, message, is_read, created_at`,
      [
        order.buyer_id,
        order.auction_id,
        id,
        "Your order has shipped! 🚚",
        `Courier: ${carrier}. Tracking: ${trackingNumber}.`,
        `order:shipped:${id}`,
      ],
    );

    const shipmentNotification = notificationResult.rows[0] ?? null;

    return {
      httpStatus: 201,
      notification: shipmentNotification,
      recipientId: order.buyer_id,
      orderId: id,
      orderStatus: "shipped",
      body: {
        success: true,
        message: "Shipment recorded successfully.",
        orderStatus: "shipped",
        shipment: shipmentResult.rows[0],
      },
    };
  });
});

// POST /api/orders/:id/confirm-delivery
// Only the winning buyer can confirm receipt.
router.post("/:id/confirm-delivery", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid order ID.",
    });
  }

  return fulfillmentTransaction(req, res, async (client) => {
    const orderResult = await client.query(
      `SELECT id, status, seller_id, auction_id
        FROM orders
       WHERE id = $1
         AND buyer_id = $2
       FOR UPDATE`,
      [id, req.userId],
    );

    if (!orderResult.rows.length) {
      return fulfillmentError(404, "Order not found.");
    }

    const order = orderResult.rows[0];

    if (order.status === "delivered") {
      return {
        commit: false,
        body: {
          success: true,
          alreadyConfirmed: true,
          orderStatus: "delivered",
        },
      };
    }

    if (order.status !== "shipped") {
      return fulfillmentError(
        409,
        "The order must be shipped before delivery confirmation.",
      );
    }

    const shipmentResult = await client.query(
      `UPDATE order_shipments
       SET delivered_at = NOW()
       WHERE order_id = $1
         AND delivered_at IS NULL
       RETURNING *`,
      [id],
    );

    if (!shipmentResult.rows.length) {
      return fulfillmentError(409, "A valid shipment record is required.");
    }

    await client.query(
      `UPDATE orders
       SET status = 'delivered',
           updated_at = NOW()
       WHERE id = $1`,
      [id],
    );

    await client.query(
      `INSERT INTO order_fulfillment_events (
         order_id, actor_id, event_type
       )
       VALUES ($1, $2, 'delivered')`,
      [id, req.userId],
    );

    const notificationResult = await client.query(
      `INSERT INTO notifications (
     user_id, auction_id, order_id,
     type, title, message, event_key
   )
   VALUES ($1, $2, $3, 'delivered', $4, $5, $6)
   ON CONFLICT (event_key) DO NOTHING
   RETURNING
     id, auction_id, order_id,
     type, title, message, is_read, created_at`,
      [
        order.seller_id,
        order.auction_id,
        id,
        "Delivery confirmed! 📦",
        "The buyer confirmed that the order was received.",
        `order:delivered:${id}`,
      ],
    );

    const deliveryNotification = notificationResult.rows[0] ?? null;

    return {
      notification: deliveryNotification,
      recipientId: order.seller_id,
      orderId: id,
      orderStatus: "delivered",
      body: {
        success: true,
        message: "Delivery confirmed.",
        orderStatus: "delivered",
        shipment: shipmentResult.rows[0],
      },
    };
  });
});

// GET /api/orders/:id/history
// Only the buyer or seller can view this history.
router.get("/:id/history", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid order ID.",
    });
  }

  try {
    const result = await pool.query(
      `WITH permitted_order AS (
         SELECT id, created_at
         FROM orders
         WHERE id = $1
           AND (buyer_id = $2 OR seller_id = $2)
       )
       SELECT
         'created'::text AS event_type,
         NULL::uuid AS actor_id,
         o.created_at AS occurred_at
       FROM permitted_order o

       UNION ALL

       SELECT
         'paid'::text,
         NULL::uuid,
         pa.verified_at
       FROM payment_attempts pa
       JOIN permitted_order o ON o.id = pa.order_id
       WHERE pa.status = 'succeeded'
         AND pa.verified_at IS NOT NULL

       UNION ALL

       SELECT
         e.event_type::text,
         e.actor_id,
         e.created_at
       FROM order_fulfillment_events e
       JOIN permitted_order o ON o.id = e.order_id

       ORDER BY occurred_at ASC`,
      [id, req.userId],
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: "Order not found.",
      });
    }

    return res.json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("Order history error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not load order history.",
    });
  }
});


// POST /api/orders/:id/review
// Only the buyer of a delivered order may review the seller.

router.post('/:id/review', async (req, res) => {
  const { id } = req.params;
  const rating = req.body?.rating;
  const rawComment = req.body?.comment ?? '';

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid order ID.'
    });
  }

  if (!Number.isInteger(rating) ||
      rating < 1 || rating > 5) {
    return res.status(400).json({
      success: false,
      message: 'Rating must be an integer from 1 to 5.'
    });
  }

  if (typeof rawComment !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Review comment must be text.'
    });
  }

  const comment = rawComment.trim();

  if (comment.length > 1000) {
    return res.status(400).json({
      success: false,
      message: 'Review cannot exceed 1000 characters.'
    });
  }

  try {
    // The database selects buyer and seller IDs itself.
    // Never trust those IDs from the request body.
    const inserted = await pool.query(
      `INSERT INTO seller_reviews (
         order_id,
         buyer_id,
         seller_id,
         rating,
         comment
       )
       SELECT
         o.id,
         o.buyer_id,
         o.seller_id,
         $3::smallint,
         $4::text
       FROM orders o
       WHERE o.id = $1
         AND o.buyer_id = $2
         AND o.status = 'delivered'
         AND o.buyer_id <> o.seller_id
       ON CONFLICT (order_id) DO NOTHING
       RETURNING
         id, order_id, seller_id,
         rating, comment, created_at`,
      [id, req.userId, rating, comment]
    );

    if (inserted.rows.length) {
      return res.status(201).json({
        success: true,
        message: 'Seller review submitted!',
        data: inserted.rows[0]
      });
    }

    // Determine why no new review was inserted.
    const existingResult = await pool.query(
      `SELECT
         o.status,
         o.seller_id,
         sr.id AS review_id,
         sr.rating,
         sr.comment
       FROM orders o
       LEFT JOIN seller_reviews sr
         ON sr.order_id = o.id
       WHERE o.id = $1
         AND o.buyer_id = $2`,
      [id, req.userId]
    );

    if (!existingResult.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Order not found.'
      });
    }

    const order = existingResult.rows[0];

    if (order.seller_id === req.userId) {
      return res.status(403).json({
        success: false,
        message: 'You cannot review yourself.'
      });
    }

    if (order.status !== 'delivered') {
      return res.status(409).json({
        success: false,
        message: 'Reviews are allowed after delivery.'
      });
    }

    if (order.review_id) {
      // Retried requests with identical content are safe.
      if (
        order.rating === rating &&
        order.comment === comment
      ) {
        return res.json({
          success: true,
          alreadyReviewed: true,
          message: 'Review was already submitted.'
        });
      }

      return res.status(409).json({
        success: false,
        message: 'This order has already been reviewed.'
      });
    }

    return res.status(409).json({
      success: false,
      message: 'Review could not be created.'
    });

  } catch (error) {
    console.error('Seller review error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not submit seller review.'
    });
  }
});


// GET /api/orders/sellers/:sellerId/reputation
// Read-only seller reputation, available to logged-in users.

router.get(
  '/sellers/:sellerId/reputation',
  async (req, res) => {
    const { sellerId } = req.params;

    if (!uuidPattern.test(sellerId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid seller ID.'
      });
    }

    try {
      const summary = await pool.query(
        `SELECT
           u.id AS seller_id,
           COUNT(sr.id)::int AS total_reviews,
           COALESCE(
             ROUND(AVG(sr.rating)::numeric, 1), 0
           )::float8 AS average_rating,
           COUNT(sr.id) FILTER (
             WHERE sr.rating = 5
           )::int AS five_star_reviews,
           COUNT(sr.id) FILTER (
             WHERE sr.rating = 4
           )::int AS four_star_reviews,
           COUNT(sr.id) FILTER (
             WHERE sr.rating = 3
           )::int AS three_star_reviews,
           COUNT(sr.id) FILTER (
             WHERE sr.rating = 2
           )::int AS two_star_reviews,
           COUNT(sr.id) FILTER (
             WHERE sr.rating = 1
           )::int AS one_star_reviews
         FROM users u
         LEFT JOIN seller_reviews sr
           ON sr.seller_id = u.id
         WHERE u.id = $1
         GROUP BY u.id`,
        [sellerId]
      );

      if (!summary.rows.length) {
        return res.status(404).json({
          success: false,
          message: 'Seller not found.'
        });
      }

      const recent = await pool.query(
        `SELECT rating, comment, created_at
         FROM seller_reviews
         WHERE seller_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT 10`,
        [sellerId]
      );

      return res.json({
        success: true,
        data: {
          ...summary.rows[0],
          recent_reviews: recent.rows
        }
      });

    } catch (error) {
      console.error('Seller reputation error:', error);

      return res.status(500).json({
        success: false,
        message: 'Could not load seller reputation.'
      });
    }
  }
);


export default router;
