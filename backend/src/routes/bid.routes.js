import { Router } from "express";
import pool from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "express-rate-limit";
import { getEffectiveBidRule } from "../services/effective-bid-policy.js";

const router = Router();

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_CENTS = 999999999999n;

function toCents(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }

  const text = String(value);

  if (!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(text)) {
    return null;
  }

  const [whole, fraction = ""] = text.split(".");

  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));

  if (cents <= 0n || cents > MAX_CENTS) {
    return null;
  }

  return cents;
}

function formatMoney(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

const bidLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many bid requests. Try again shortly.",
  },
});

// Place a real bid
router.post("/:id/bids", bidLimiter, requireAuth, async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid auction ID.",
    });
  }

  const requestId = req.body?.requestId;

  if (typeof requestId !== "string" || !uuidPattern.test(requestId)) {
    return res.status(400).json({
      success: false,
      message: "A valid bid request ID is required.",
    });
  }

  const amount = toCents(req.body?.amount);

  if (amount === null) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid bid amount.",
    });
  }

  let client;
  let inTransaction = false;

  try {
    client = await pool.connect();

    await client.query("BEGIN");
    inTransaction = true;

    const result = await client.query(
      `SELECT
         a.starting_price,
         a.current_bid,
         a.min_increment,
         a.start_at,
         a.end_at,
         a.status AS auction_status,
         p.seller_id,
         p.status AS product_status
       FROM auctions a
       JOIN products p ON p.id = a.product_id
       WHERE a.id = $1
       FOR UPDATE OF a`,
      [id],
    );

    const reject = async (status, message) => {
      await client.query("ROLLBACK");
      inTransaction = false;

      return res.status(status).json({
        success: false,
        message,
      });
    };

    if (!result.rows.length) {
      return await reject(404, "Auction not found.");
    }

    const auction = result.rows[0];

    const existingRequest = await client.query(
      `SELECT
     id, auction_id, bidder_id,
     amount, created_at
   FROM bids
   WHERE bidder_id = $1
     AND request_id = $2
   LIMIT 1`,
      [req.userId, requestId],
    );

    if (existingRequest.rows.length) {
      const previous = existingRequest.rows[0];

      await client.query("ROLLBACK");
      inTransaction = false;

      if (previous.auction_id !== id || toCents(previous.amount) !== amount) {
        return res.status(409).json({
          success: false,
          message: "Request ID was already used for a different bid.",
        });
      }

      return res.status(200).json({
        success: true,
        alreadyProcessed: true,
        message: "This bid was already recorded.",
        bid: previous,
      });
    }

    if (auction.seller_id === req.userId) {
      return await reject(403, "You cannot bid on your own product.");
    }

    const timeResult = await client.query(
      "SELECT clock_timestamp() AS current_time",
    );

    const currentTime = timeResult.rows[0].current_time.getTime();

    if (
      auction.auction_status !== "live" ||
      auction.product_status !== "published" ||
      currentTime < new Date(auction.start_at).getTime() ||
      currentTime >= new Date(auction.end_at).getTime()
    ) {
      return await reject(409, "This auction is not accepting bids.");
    }

    // Step 40: Platform-controlled bid increments.
    // Keep legacy rules until seller and buyer UI
    // are updated and the rollout is approved.
    const platformPolicyEnabled =
      process.env.BIDMOB_PLATFORM_BID_POLICY === "enabled";

    let minimum;

    if (platformPolicyEnabled) {
      // Read the active database policy inside the
      // same transaction as bid validation.
      const rule = await getEffectiveBidRule(client, {
        startingPrice: auction.starting_price,
        currentBid: auction.current_bid,
      });

      minimum = toCents(rule.minimumBid);

      if (minimum === null) {
        throw new Error("Invalid platform minimum bid.");
      }
    } else {
      minimum =
        auction.current_bid === null
          ? toCents(auction.starting_price)
          : toCents(auction.current_bid) + toCents(auction.min_increment);
    }

    if (amount < minimum) {
      return await reject(409, `Minimum bid is \u20B9${formatMoney(minimum)}`);
    }

    const bidAmount = formatMoney(amount);

    const previousLeaderResult = await client.query(
      `SELECT bidder_id
       FROM bids
      WHERE auction_id = $1
      ORDER BY amount DESC, created_at ASC, id ASC
      LIMIT 1`,
      [id],
    );

    const previousLeaderId = previousLeaderResult.rows[0]?.bidder_id ?? null;

    const bidResult = await client.query(
      `INSERT INTO bids
     (auction_id, bidder_id, amount, request_id)
   VALUES ($1, $2, $3, $4)
   RETURNING id, amount, request_id, created_at`,
      [id, req.userId, bidAmount, requestId],
    );

    await client.query(
      `UPDATE auctions
       SET current_bid = $1
       WHERE id = $2`,
      [bidAmount, id],
    );

    const countResult = await client.query(
      `SELECT COUNT(*)::integer AS total
       FROM bids
       WHERE auction_id = $1`,
      [id],
    );

    let outbidNotification = null;

    if (previousLeaderId && previousLeaderId !== req.userId) {
      const notificationResult = await client.query(
        `INSERT INTO notifications
       (user_id, auction_id, type,
        title, message, event_key)
        VALUES ($1, $2, 'outbid', $3, $4, $5)
        ON CONFLICT (event_key) DO NOTHING
        RETURNING id, auction_id, type, title,
               message, is_read, created_at`,
        [
          previousLeaderId,
          id,
          "You were outbid!",
          `Another buyer placed a higher bid of \u20B9${bidAmount}.`,
          `outbid:${bidResult.rows[0].id}`,
        ],
      );

      outbidNotification = notificationResult.rows[0] ?? null;
    }

    await client.query("COMMIT");
    inTransaction = false;

    const update = {
      auctionId: id,
      currentBid: bidAmount,
      bidCount: countResult.rows[0].total,
      createdAt: bidResult.rows[0].created_at,
    };

    const io = req.app.get("io");

    io.to(`auction:${id}`).emit("auction:bid", update);

    if (outbidNotification && previousLeaderId) {
      io.to(`user:${previousLeaderId}`).emit(
        "notification:new",
        outbidNotification,
      );
    }

    return res.status(201).json({
      success: true,
      message: "Bid placed successfully!",
      bid: bidResult.rows[0],
      auction: update,
    });
  } catch (error) {
    if (client && inTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }
    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "This bid request has already been used.",
      });
    }
    console.error("Bidding error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Could not place bid.",
    });
  } finally {
    if (client) client.release();
  }
});

/**
 * GET /api/auctions/:id/bid-rule
 * Returns the authoritative minimum next bid.
 */
router.get("/:id/bid-rule", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid auction ID.",
    });
  }

  try {
    const result = await pool.query(
      `SELECT
         starting_price,
         current_bid,
         min_increment
       FROM auctions
       WHERE id = $1`,
      [id],
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: "Auction not found.",
      });
    }

    const auction = result.rows[0];

    const platformEnabled =
      process.env.BIDMOB_PLATFORM_BID_POLICY === "enabled";

    let minimumBid;
    let minimumIncrement;
    let policyVersion = null;

    if (platformEnabled) {
      const rule = await getEffectiveBidRule(pool, {
        startingPrice: auction.starting_price,
        currentBid: auction.current_bid,
      });

      minimumBid = rule.minimumBid;
      minimumIncrement = rule.minimumIncrement;
      policyVersion = rule.policyVersion;
    } else {
      const increment = toCents(auction.min_increment);
      const starting = toCents(auction.starting_price);

      const current =
        auction.current_bid === null ? null : toCents(auction.current_bid);

      if (
        increment === null ||
        starting === null ||
        (auction.current_bid !== null && current === null)
      ) {
        throw new Error("Invalid auction pricing.");
      }

      const minimum = current === null ? starting : current + increment;

      minimumBid = formatMoney(minimum);
      minimumIncrement = formatMoney(increment);
    }

    return res.json({
      success: true,
      auctionId: id,
      minimumBid,
      minimumIncrement,
      policyVersion,
    });
  } catch (error) {
    console.error("Bid rule error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Could not load minimum bid.",
    });
  }
});

// Retrieve recent bid history
router.get("/:id/bids", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid auction ID.",
    });
  }

  try {
    const result = await pool.query(
      `SELECT id, amount, created_at
       FROM bids
       WHERE auction_id = $1
       ORDER BY amount DESC, created_at DESC
       LIMIT 25`,
      [id],
    );

    res.json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error("Bid history error:", error.message);

    res.status(500).json({
      success: false,
      message: "Could not load bid history.",
    });
  }
});

export default router;
