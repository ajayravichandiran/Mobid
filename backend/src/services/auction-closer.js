import pool from "../db.js";

async function closeAuction(auctionId, io) {
  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query("BEGIN");
    inTransaction = true;

    const auctionResult = await client.query(
      `SELECT id
       FROM auctions
       WHERE id = $1
         AND status = 'live'
         AND end_at <= clock_timestamp()
       FOR UPDATE`,
      [auctionId],
    );

    if (!auctionResult.rows.length) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return;
    }

    const bidResult = await client.query(
      `SELECT id, bidder_id, amount
       FROM bids
       WHERE auction_id = $1
       ORDER BY amount DESC, created_at ASC, id ASC
       LIMIT 1`,
      [auctionId],
    );

    const winner = bidResult.rows[0] || null;

    await client.query(
      `INSERT INTO auction_results
       (
         auction_id,
         winning_bid_id,
         winner_id,
         winning_amount
       )
       VALUES ($1, $2, $3, $4)`,
      [
        auctionId,
        winner?.id ?? null,
        winner?.bidder_id ?? null,
        winner?.amount ?? null,
      ],
    );

    await client.query(
      `UPDATE auctions
       SET status = 'ended',
           current_bid = $2
       WHERE id = $1`,
      [auctionId, winner?.amount ?? null],
    );

    let winNotification = null;

    if (winner) {
      const notificationResult = await client.query(
        `INSERT INTO notifications
       (user_id, auction_id, type,
        title, message, event_key)
     VALUES ($1, $2, 'won', $3, $4, $5)
     ON CONFLICT (event_key) DO NOTHING
     RETURNING id, auction_id, type, title,
               message, is_read, created_at`,
        [
          winner.bidder_id,
          auctionId,
          "You won an auction! 🏆",
          `Congratulations! Your winning bid was ₹${winner.amount}.`,
          `won:${auctionId}`,
        ],
      );

      winNotification = notificationResult.rows[0] ?? null;
    }

    const orderResult = await client.query(
      `INSERT INTO orders (
     auction_id,
     buyer_id,
     seller_id,
     winning_amount,
     status
   )
   SELECT
     ar.auction_id,
     ar.winner_id,
     p.seller_id,
     ar.winning_amount,
     'awaiting_payment'
   FROM auction_results ar
   JOIN auctions a
     ON a.id = ar.auction_id
   JOIN products p
     ON p.id = a.product_id
   WHERE ar.auction_id = $1
     AND a.status = 'ended'
     AND ar.winner_id IS NOT NULL
     AND ar.winning_amount > 0
     AND ar.winner_id <> p.seller_id
   ON CONFLICT (auction_id) DO NOTHING
   RETURNING id, auction_id, buyer_id,
             seller_id, winning_amount, status`,
      [auctionId],
    );

    const newOrder = orderResult.rows[0] ?? null;

    await client.query("COMMIT");
    inTransaction = false;

    const update = {
      auctionId,
      status: "ended",
      hasWinner: Boolean(winner),
      winningAmount: winner?.amount ?? null,
    };

    io.to(`auction:${auctionId}`).emit("auction:ended", update);

    if (newOrder) {
      io.to(`user:${newOrder.buyer_id}`).emit("order:created", {
        id: newOrder.id,
        auction_id: newOrder.auction_id,
        status: newOrder.status,
      });

      io.to(`user:${newOrder.seller_id}`).emit("order:created", {
        id: newOrder.id,
        auction_id: newOrder.auction_id,
        status: newOrder.status,
      });
    }

    if (winNotification && winner) {
      io.to(`user:${winner.bidder_id}`).emit(
        "notification:new",
        winNotification,
      );
    }

    console.log(
      `Auction ${auctionId} closed. Winner: ${winner?.bidder_id || "None"}`,
    );
  } catch (error) {
    if (inTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error(`Auction closing failed (${auctionId}):`, error.message);
  } finally {
    client.release();
  }
}

async function activateScheduledAuctions(io) {
  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query("BEGIN");
    inTransaction = true;

    const due = await client.query(
      `SELECT a.id, p.title AS product_title
       FROM auctions a
       JOIN products p ON p.id = a.product_id
       WHERE a.status = 'scheduled'
         AND a.start_at <= clock_timestamp()
         AND a.end_at > clock_timestamp()
       FOR UPDATE OF a
       LIMIT 50`,
    );

    if (!due.rows.length) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return;
    }

    const ids = due.rows.map((r) => r.id);

    await client.query(
      `UPDATE auctions
       SET status = 'live'
       WHERE id = ANY($1::uuid[])`,
      [ids],
    );

    const notifRes = await client.query(
      `INSERT INTO notifications (user_id, auction_id, type, title, message, event_key)
       SELECT
         w.user_id,
         a.id,
         'watch_live',
         'Auction is LIVE now! 🔨',
         LEFT('"' || p.title || '" has started! Place your bid now.', 240),
         'watch:live:' || w.user_id::text || ':' || a.id::text
       FROM auction_watchlist w
       JOIN auctions a ON a.id = w.auction_id
       JOIN products p ON p.id = a.product_id
       WHERE a.id = ANY($1::uuid[])
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id, user_id, auction_id, order_id, type, title, message, is_read, created_at`,
      [ids],
    );

    await client.query("COMMIT");
    inTransaction = false;

    for (const row of due.rows) {
      io.to(`auction:${row.id}`).emit("auction:started", {
        auctionId: row.id,
        status: "live",
      });
    }

    for (const notif of notifRes.rows) {
      io.to(`user:${notif.user_id}`).emit("notification:new", notif);
    }

    console.log(`Activated ${due.rows.length} scheduled auction(s).`);
  } catch (error) {
    if (inTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("Activate scheduled auctions error:", error.message);
  } finally {
    client.release();
  }
}

export function startAuctionCloser(io) {
  let running = false;

  async function checkExpiredAuctions() {
    if (running) return;

    running = true;

    try {
      await activateScheduledAuctions(io);

      const result = await pool.query(
        `SELECT id
         FROM auctions
         WHERE status = 'live'
           AND end_at <= clock_timestamp()
         ORDER BY end_at ASC
         LIMIT 50`,
      );

      for (const auction of result.rows) {
        await closeAuction(auction.id, io);
      }
    } catch (error) {
      console.error("Auction scheduler error:", error.message);
    } finally {
      running = false;
    }
  }

  void checkExpiredAuctions();

  const interval = setInterval(() => {
    void checkExpiredAuctions();
  }, 3000);

  console.log("Auction closing scheduler started.");
  return () => clearInterval(interval);
}