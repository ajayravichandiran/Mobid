import pool from "../db.js";

export function startWatchlistReminderWorker(io) {
  let running = false;

  async function checkReminders() {
    if (running) return;

    running = true;

    try {
      const result = await pool.query(
        `WITH candidates AS (
           SELECT
             w.user_id,
             a.id AS auction_id,
             p.title AS product_title,
             (
               'watch:ending:' ||
               w.user_id::text || ':' ||
               a.id::text
             ) AS event_key
           FROM auction_watchlist w
           JOIN auctions a
             ON a.id = w.auction_id
           JOIN products p
             ON p.id = a.product_id
           WHERE a.status = 'live'
             AND a.end_at > NOW()
             AND a.end_at <= NOW() + INTERVAL '15 minutes'
             AND NOT EXISTS (
               SELECT 1
               FROM notifications n
               WHERE n.event_key =
                 'watch:ending:' ||
                 w.user_id::text || ':' ||
                 a.id::text
             )
           ORDER BY a.end_at ASC, w.user_id
           LIMIT 200
         )
         INSERT INTO notifications (
           user_id,
           auction_id,
           type,
           title,
           message,
           event_key
         )
         SELECT
           c.user_id,
           c.auction_id,
           'watch_ending',
           'Auction ending soon! ⏰',
           LEFT(
             'The auction for "' ||
             c.product_title ||
             '" ends within 15 minutes.',
             240
           ),
           c.event_key
         FROM candidates c
         ON CONFLICT (event_key) DO NOTHING
         RETURNING
           id,
           user_id,
           auction_id,
           order_id,
           type,
           title,
           message,
           is_read,
           created_at`,
      );
      const startingResult = await pool.query(
        `WITH candidates AS (
           SELECT
             w.user_id,
             a.id AS auction_id,
             p.title AS product_title,
             ('watch:starting:' || w.user_id::text || ':' || a.id::text) AS event_key
           FROM auction_watchlist w
           JOIN auctions a ON a.id = w.auction_id
           JOIN products p ON p.id = a.product_id
           WHERE a.status = 'scheduled'
             AND a.start_at > NOW()
             AND a.start_at <= NOW() + INTERVAL '15 minutes'
             AND NOT EXISTS (
               SELECT 1 FROM notifications n
               WHERE n.event_key = 'watch:starting:' || w.user_id::text || ':' || a.id::text
             )
           ORDER BY a.start_at ASC, w.user_id
           LIMIT 200
         )
         INSERT INTO notifications (user_id, auction_id, type, title, message, event_key)
         SELECT
           c.user_id,
           c.auction_id,
           'watch_starting',
           'Upcoming auction starting soon! ⏰',
           LEFT('"' || c.product_title || '" goes live within 15 minutes!', 240),
           c.event_key
         FROM candidates c
         ON CONFLICT (event_key) DO NOTHING
         RETURNING id, user_id, auction_id, order_id, type, title, message, is_read, created_at`,
      );
      const totalReminders = result.rows.length + startingResult.rows.length;
      if (totalReminders) {
        console.log(
          `Watchlist reminders created: ${totalReminders} (ending: ${result.rows.length}, starting: ${startingResult.rows.length})`,
        );
      }

      for (const notification of startingResult.rows) {
        try {
          io.to(`user:${notification.user_id}`).emit(
            "notification:new",
            notification,
          );
        } catch (error) {
          console.error("Watch starting socket error:", error);
        }
      }

      // Database inserts are committed before this point.
      for (const notification of result.rows) {
        try {
          io.to(`user:${notification.user_id}`).emit(
            "notification:new",
            notification,
          );
        } catch (error) {
          console.error("Watch alert socket error:", error);
        }
      }

      if (result.rows.length) {
        console.log(`Watchlist reminders created: ${result.rows.length}`);
      }
    } catch (error) {
      console.error("Watchlist reminder worker:", error);
    } finally {
      running = false;
    }
  }

  // Check when the worker starts.
  void checkReminders();

  // Continue checking every minute.
  const interval = setInterval(() => {
    void checkReminders();
  }, 60_000);

  return () => clearInterval(interval);
}
