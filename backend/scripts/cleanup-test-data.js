import "dotenv/config";
import pool from "../src/db.js";

const TESTER_EMAILS = [
  "seller1@mobid.test",
  "seller2@mobid.test",
  "buyer1@mobid.test",
  "buyer2@mobid.test",
];

const FIXTURE_TITLES = [
  "MoBid Test Seed: Live Headphones",
  "MoBid Test Seed: Model Car",
  "MoBid Test Seed: Designer Watch",
  "MoBid Test Seed: Lounge Chair",
  "MoBid Test Seed: Collectible Figure",
  "MoBid Test Seed: Pending Running Shoes",
  "MoBid Test Seed: Pending Home Lamp",
];

function databaseTarget() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (connectionString) {
    try {
      const url = new URL(connectionString);
      return {
        host: `${url.hostname}${url.port ? `:${url.port}` : ""}`,
        database: decodeURIComponent(url.pathname.replace(/^\/+/, "")) || "(not set)",
      };
    } catch {
      return { host: "(unparseable DATABASE_URL)", database: "(not available)" };
    }
  }

  return {
    host: `${process.env.PGHOST || "localhost"}:${process.env.PGPORT || "5432"}`,
    database: process.env.PGDATABASE || "(not set)",
  };
}

function logDatabaseTarget() {
  const target = databaseTarget();
  console.log(`Target database host: ${target.host}`);
  console.log(`Target database name: ${target.database}`);
}

async function loadTargets(client) {
  const users = await client.query(
    `SELECT id
     FROM users
     WHERE email = ANY($1::text[])`,
    [TESTER_EMAILS],
  );
  const userIds = users.rows.map(({ id }) => id);

  const products = await client.query(
    `SELECT id
     FROM products
     WHERE seller_id = ANY($1::uuid[])
        OR (title = ANY($2::text[])
            AND description LIKE 'MoBid test fixture:%')`,
    [userIds, FIXTURE_TITLES],
  );
  const productIds = products.rows.map(({ id }) => id);

  const auctions = await client.query(
    `SELECT id
     FROM auctions
     WHERE product_id = ANY($1::uuid[])`,
    [productIds],
  );
  const auctionIds = auctions.rows.map(({ id }) => id);

  const orders = await client.query(
    `SELECT id
     FROM orders
     WHERE auction_id = ANY($1::uuid[])`,
    [auctionIds],
  );
  const orderIds = orders.rows.map(({ id }) => id);

  return { userIds, productIds, auctionIds, orderIds };
}

async function lockTargets(client, targets) {
  await client.query(
    "SELECT id FROM users WHERE id = ANY($1::uuid[]) FOR UPDATE",
    [targets.userIds],
  );
  await client.query(
    "SELECT id FROM products WHERE id = ANY($1::uuid[]) FOR UPDATE",
    [targets.productIds],
  );
  await client.query(
    "SELECT id FROM auctions WHERE id = ANY($1::uuid[]) FOR UPDATE",
    [targets.auctionIds],
  );
  await client.query(
    "SELECT id FROM orders WHERE id = ANY($1::uuid[]) FOR UPDATE",
    [targets.orderIds],
  );
}

async function matchingCounts(client, targets) {
  const result = await client.query(
    `SELECT
       (SELECT COUNT(*)::integer
        FROM users
        WHERE id = ANY($1::uuid[])) AS tester_users,
       (SELECT COUNT(*)::integer
        FROM products
        WHERE id = ANY($2::uuid[])) AS products,
       (SELECT COUNT(*)::integer
        FROM product_images
        WHERE product_id = ANY($2::uuid[])) AS product_images,
       (SELECT COUNT(*)::integer
        FROM auctions
        WHERE id = ANY($3::uuid[])) AS auctions,
       (SELECT COUNT(*)::integer
        FROM bids
        WHERE auction_id = ANY($3::uuid[])
           OR bidder_id = ANY($1::uuid[])) AS bids,
       (SELECT COUNT(*)::integer
        FROM auction_results
        WHERE auction_id = ANY($3::uuid[])) AS auction_results,
       (SELECT COUNT(*)::integer
        FROM auction_watchlist
        WHERE auction_id = ANY($3::uuid[])
           OR user_id = ANY($1::uuid[])) AS watchlist_rows,
       (SELECT COUNT(*)::integer
        FROM notifications
        WHERE auction_id = ANY($3::uuid[])
           OR product_id = ANY($2::uuid[])
           OR user_id = ANY($1::uuid[])
           OR order_id = ANY($4::uuid[])) AS notifications,
       (SELECT COUNT(*)::integer
        FROM orders
        WHERE auction_id = ANY($3::uuid[])
           OR buyer_id = ANY($1::uuid[])
           OR seller_id = ANY($1::uuid[])) AS orders,
       (SELECT COUNT(*)::integer
        FROM order_shipping_addresses
        WHERE order_id = ANY($4::uuid[])) AS shipping_addresses,
       (SELECT COUNT(*)::integer
        FROM order_shipments
        WHERE order_id = ANY($4::uuid[])) AS shipments,
       (SELECT COUNT(*)::integer
        FROM order_fulfillment_events
        WHERE order_id = ANY($4::uuid[])
           OR actor_id = ANY($1::uuid[])) AS fulfillment_events,
       (SELECT COUNT(*)::integer
        FROM seller_reviews
        WHERE order_id = ANY($4::uuid[])
           OR buyer_id = ANY($1::uuid[])
           OR seller_id = ANY($1::uuid[])) AS seller_reviews,
       (SELECT COUNT(*)::integer
        FROM payment_attempts
        WHERE order_id = ANY($4::uuid[])
           OR buyer_id = ANY($1::uuid[])) AS payment_attempts`,
    [targets.userIds, targets.productIds, targets.auctionIds, targets.orderIds],
  );
  return result.rows[0];
}

async function assertNoExternalReferences(client, targets) {
  const result = await client.query(
    `SELECT
       (SELECT COUNT(*)::integer
        FROM bids
        WHERE auction_id = ANY($2::uuid[])
          AND bidder_id <> ALL($1::uuid[])) AS outside_bids,
       (SELECT COUNT(*)::integer
        FROM bids
        WHERE bidder_id = ANY($1::uuid[])
          AND auction_id <> ALL($2::uuid[])) AS tester_bids_outside_fixture,
       (SELECT COUNT(*)::integer
        FROM auction_watchlist
        WHERE auction_id = ANY($2::uuid[])
          AND user_id <> ALL($1::uuid[])) AS outside_watchers,
       (SELECT COUNT(*)::integer
        FROM notifications
        WHERE (auction_id = ANY($2::uuid[]) OR product_id = ANY($3::uuid[]))
          AND user_id <> ALL($1::uuid[])) AS outside_notifications,
       (SELECT COUNT(*)::integer
        FROM auction_results
        WHERE auction_id = ANY($2::uuid[])
          AND winner_id IS NOT NULL
          AND winner_id <> ALL($1::uuid[])) AS outside_winners,
       (SELECT COUNT(*)::integer
        FROM auction_results
        WHERE winner_id = ANY($1::uuid[])
          AND auction_id <> ALL($2::uuid[])) AS tester_winners_outside_fixture,
       (SELECT COUNT(*)::integer
        FROM notifications
        WHERE order_id = ANY($4::uuid[])
          AND user_id <> ALL($1::uuid[])) AS outside_order_notifications,
       (SELECT COUNT(*)::integer
        FROM orders
        WHERE (auction_id = ANY($2::uuid[])
               AND (buyer_id <> ALL($1::uuid[]) OR seller_id <> ALL($1::uuid[])))
           OR ((buyer_id = ANY($1::uuid[]) OR seller_id = ANY($1::uuid[]))
               AND auction_id <> ALL($2::uuid[]))) AS outside_orders,
       (SELECT COUNT(*)::integer
        FROM orders
        WHERE auction_id = ANY($2::uuid[])
          AND status IN ('paid', 'shipped', 'delivered')) AS completed_orders,
       (SELECT COUNT(*)::integer
        FROM seller_reviews
        WHERE (buyer_id = ANY($1::uuid[]) OR seller_id = ANY($1::uuid[]))
          AND order_id <> ALL($4::uuid[])) AS outside_reviews,
       (SELECT COUNT(*)::integer
        FROM order_fulfillment_events
        WHERE actor_id = ANY($1::uuid[])
          AND order_id <> ALL($4::uuid[])) AS outside_fulfillment_events,
       (SELECT COUNT(*)::integer
        FROM payment_attempts
        WHERE order_id = ANY($4::uuid[])
           OR buyer_id = ANY($1::uuid[])) AS payment_attempts,
       (SELECT COUNT(*)::integer
        FROM bid_increment_policy_admins
        WHERE user_id = ANY($1::uuid[])) AS policy_admins,
       (SELECT COUNT(*)::integer
        FROM bid_increment_policy_versions
        WHERE created_by = ANY($1::uuid[])) AS policy_versions`,
    [
      targets.userIds,
      targets.auctionIds,
      targets.productIds,
      targets.orderIds,
    ],
  );
  const counts = result.rows[0];
  const blockers = Object.entries(counts).filter(([, count]) => count > 0);

  if (blockers.length) {
    throw new Error(
      `Refusing cleanup because non-fixture or protected references exist: ${blockers
        .map(([name, count]) => `${name}=${count}`)
        .join(", ")}`,
    );
  }
}

async function deleteTargets(client, targets) {
  const { userIds, productIds, auctionIds, orderIds } = targets;

  await client.query(
    `DELETE FROM notifications
     WHERE user_id = ANY($1::uuid[])
        OR auction_id = ANY($2::uuid[])
        OR product_id = ANY($3::uuid[])
        OR order_id = ANY($4::uuid[])`,
    [userIds, auctionIds, productIds, orderIds],
  );
  await client.query(
    `DELETE FROM auction_watchlist
     WHERE user_id = ANY($1::uuid[])
        OR auction_id = ANY($2::uuid[])`,
    [userIds, auctionIds],
  );
  await client.query(
    `DELETE FROM seller_reviews
     WHERE buyer_id = ANY($1::uuid[])
        OR seller_id = ANY($1::uuid[])
        OR order_id = ANY($2::uuid[])`,
    [userIds, orderIds],
  );
  await client.query(
    `DELETE FROM order_fulfillment_events
     WHERE order_id = ANY($1::uuid[])
        OR actor_id = ANY($2::uuid[])`,
    [orderIds, userIds],
  );
  await client.query(
    "DELETE FROM order_shipping_addresses WHERE order_id = ANY($1::uuid[])",
    [orderIds],
  );
  await client.query(
    "DELETE FROM order_shipments WHERE order_id = ANY($1::uuid[])",
    [orderIds],
  );
  await client.query(
    `DELETE FROM auction_results
     WHERE auction_id = ANY($1::uuid[])`,
    [auctionIds],
  );
  await client.query(
    `DELETE FROM orders
     WHERE auction_id = ANY($1::uuid[])
        OR buyer_id = ANY($2::uuid[])
        OR seller_id = ANY($2::uuid[])`,
    [auctionIds, userIds],
  );
  await client.query(
    `DELETE FROM bids
     WHERE auction_id = ANY($1::uuid[])
        OR bidder_id = ANY($2::uuid[])`,
    [auctionIds, userIds],
  );
  await client.query(
    "DELETE FROM auctions WHERE id = ANY($1::uuid[])",
    [auctionIds],
  );
  await client.query(
    "DELETE FROM product_images WHERE product_id = ANY($1::uuid[])",
    [productIds],
  );
  await client.query(
    "DELETE FROM products WHERE id = ANY($1::uuid[])",
    [productIds],
  );
  await client.query(
    "DELETE FROM users WHERE id = ANY($1::uuid[])",
    [userIds],
  );
}

async function cleanupTestData() {
  logDatabaseTarget();
  const client = await pool.connect();

  try {
    if (!process.argv.includes("--confirm")) {
      const targets = await loadTargets(client);
      const counts = await matchingCounts(client, targets);
      console.log("Matching row counts (preview only):", counts);
      console.log("No data was deleted. Rerun with --confirm to remove these test rows.");
      return;
    }

    await client.query("BEGIN");
    let targets = await loadTargets(client);
    await lockTargets(client, targets);
    targets = await loadTargets(client);

    const counts = await matchingCounts(client, targets);
    console.log("Matching row counts:", counts);
    await assertNoExternalReferences(client, targets);
    await deleteTargets(client, targets);
    await client.query("COMMIT");
    console.log("Test data cleanup completed.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

cleanupTestData()
  .catch((error) => {
    console.error(`Test data cleanup failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
