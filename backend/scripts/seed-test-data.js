import "dotenv/config";
import bcrypt from "bcryptjs";
import pool from "../src/db.js";

const TESTERS = [
  { name: "MoBid Test Seller One", email: "seller1@mobid.test" },
  { name: "MoBid Test Seller Two", email: "seller2@mobid.test" },
  { name: "MoBid Test Buyer One", email: "buyer1@mobid.test" },
  { name: "MoBid Test Buyer Two", email: "buyer2@mobid.test" },
];

const CATEGORY_NAMES = [
  "Electronics",
  "Vehicles",
  "Fashion",
  "Furniture",
  "Collectibles",
  "Sports",
  "Home",
];

const LIVE_AUCTIONS = [
  {
    key: "live-electronics",
    title: "MoBid Test Seed: Live Headphones",
    description:
      "MoBid test fixture: electronics auction for marketplace and bid-history checks.",
    seller: "seller1@mobid.test",
    category: "Electronics",
    condition: "New",
    price: "250.00",
    increment: "20.00",
    endHours: 6,
    image:
      "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=1200&q=80",
  },
  {
    key: "live-vehicles",
    title: "MoBid Test Seed: Model Car",
    description: "MoBid test fixture: vehicle collectible at a separate price tier.",
    seller: "seller2@mobid.test",
    category: "Vehicles",
    condition: "Used - Like New",
    price: "5000.00",
    increment: "100.00",
    endHours: 12,
    image:
      "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1200&q=80",
  },
  {
    key: "live-fashion",
    title: "MoBid Test Seed: Designer Watch",
    description: "MoBid test fixture: fashion auction at a premium starting price.",
    seller: "seller1@mobid.test",
    category: "Fashion",
    condition: "Used - Good",
    price: "50000.00",
    increment: "500.00",
    endHours: 20,
    image:
      "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1200&q=80",
  },
];

const UPCOMING_AUCTIONS = [
  {
    title: "MoBid Test Seed: Lounge Chair",
    description: "MoBid test fixture: furniture auction scheduled to start soon.",
    seller: "seller2@mobid.test",
    category: "Furniture",
    condition: "New",
    price: "12000.00",
    increment: "250.00",
    startHours: 2,
    durationHours: 24,
    image:
      "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=1200&q=80",
  },
  {
    title: "MoBid Test Seed: Collectible Figure",
    description: "MoBid test fixture: collectible auction scheduled for a later start.",
    seller: "seller1@mobid.test",
    category: "Collectibles",
    condition: "New",
    price: "75000.00",
    increment: "1000.00",
    startHours: 8,
    durationHours: 48,
    image:
      "https://images.unsplash.com/photo-1578632767115-351597cf2477?auto=format&fit=crop&w=1200&q=80",
  },
];

const PENDING_PRODUCTS = [
  {
    title: "MoBid Test Seed: Pending Running Shoes",
    description: "MoBid test fixture: product awaiting the admin verification workflow.",
    seller: "seller1@mobid.test",
    category: "Sports",
    condition: "New",
    price: "8500.00",
    durationHours: 24,
    image:
      "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=1200&q=80",
  },
  {
    title: "MoBid Test Seed: Pending Home Lamp",
    description: "MoBid test fixture: second product awaiting admin review.",
    seller: "seller2@mobid.test",
    category: "Home",
    condition: "Used - Like New",
    price: "3200.00",
    durationHours: 48,
    image:
      "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=1200&q=80",
  },
];

const SAMPLE_BIDS = [
  {
    requestId: "4c5a0000-0000-4000-8000-000000000001",
    bidder: "buyer1@mobid.test",
    amount: "250.00",
  },
  {
    requestId: "4c5a0000-0000-4000-8000-000000000002",
    bidder: "buyer2@mobid.test",
    amount: "270.00",
  },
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

function validatePassword() {
  const password = process.env.SEED_PASSWORD;
  const byteLength = password ? Buffer.byteLength(password, "utf8") : 0;

  if (!password) {
    throw new Error("SEED_PASSWORD is required; provide it through the environment.");
  }
  if (byteLength < 10 || byteLength > 72) {
    throw new Error("SEED_PASSWORD must be between 10 and 72 UTF-8 bytes.");
  }
  return password;
}

async function upsertUser(client, tester, passwordHash) {
  const result = await client.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'user')
     ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name,
           password_hash = EXCLUDED.password_hash,
           role = 'user'
     RETURNING id`,
    [tester.name, tester.email, passwordHash],
  );
  return result.rows[0].id;
}

async function ensureCategory(client, name) {
  const result = await client.query(
    `INSERT INTO categories (name)
     VALUES ($1)
     ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [name],
  );
  return result.rows[0].id;
}

async function upsertProduct(client, product, userIds, categoryIds, status, scheduledStartHours = null) {
  const sellerId = userIds.get(product.seller);
  const categoryId = categoryIds.get(product.category);
  const existing = await client.query(
    `SELECT id
     FROM products
     WHERE seller_id = $1 AND title = $2
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [sellerId, product.title],
  );

  const scheduledStartAt =
    scheduledStartHours === null
      ? null
      : new Date(Date.now() + scheduledStartHours * 60 * 60 * 1000).toISOString();

  if (existing.rows.length) {
    const updated = await client.query(
      `UPDATE products
       SET category_id = $1,
           title = $2,
           description = $3,
           condition = $4,
           status = $5,
           expected_price = $6,
           fair_price = NULL,
           duration_hours = $7,
           scheduled_start_at = $8,
           admin_note = NULL,
           reviewed_by = NULL,
           reviewed_at = NULL
       WHERE id = $9
       RETURNING id`,
      [
        categoryId,
        product.title,
        product.description,
        product.condition,
        status,
        product.price,
        product.durationHours || 24,
        scheduledStartAt,
        existing.rows[0].id,
      ],
    );
    return updated.rows[0].id;
  }

  const inserted = await client.query(
    `INSERT INTO products
       (seller_id, category_id, title, description, condition, status,
        expected_price, duration_hours, scheduled_start_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      sellerId,
      categoryId,
      product.title,
      product.description,
      product.condition,
      status,
      product.price,
      product.durationHours || 24,
      scheduledStartAt,
    ],
  );
  return inserted.rows[0].id;
}

async function upsertProductImage(client, productId, imageUrl) {
  const existing = await client.query(
    `SELECT id
     FROM product_images
     WHERE product_id = $1 AND sort_order = 0
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [productId],
  );

  if (existing.rows.length) {
    await client.query(
      `UPDATE product_images
       SET image_url = $1
       WHERE id = $2`,
      [imageUrl, existing.rows[0].id],
    );
    return;
  }

  await client.query(
    `INSERT INTO product_images (product_id, image_url, sort_order)
     VALUES ($1, $2, 0)`,
    [productId, imageUrl],
  );
}

async function upsertAuction(client, productId, auction, status) {
  const existing = await client.query(
    `SELECT id
     FROM auctions
     WHERE product_id = $1
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [productId],
  );

  let result;
  if (status === "live") {
    const values = [
      productId,
      auction.price,
      auction.increment,
      auction.endHours,
    ];

    result = existing.rows.length
      ? await client.query(
          `UPDATE auctions
           SET starting_price = $2,
               min_increment = $3,
               current_bid = NULL,
               start_at = NOW() - INTERVAL '5 minutes',
               end_at = NOW() + ($4::integer * INTERVAL '1 hour'),
               status = 'live'
           WHERE id = $1
           RETURNING id`,
          [existing.rows[0].id, ...values.slice(1)],
        )
      : await client.query(
          `INSERT INTO auctions
             (product_id, starting_price, min_increment, current_bid,
              start_at, end_at, status)
           VALUES ($1, $2, $3, NULL, NOW() - INTERVAL '5 minutes',
                   NOW() + ($4::integer * INTERVAL '1 hour'), 'live')
           RETURNING id`,
          values,
        );
  } else {
    const values = [
      productId,
      auction.price,
      auction.increment,
      auction.startHours,
      auction.durationHours,
    ];
    result = existing.rows.length
      ? await client.query(
          `UPDATE auctions
           SET starting_price = $2,
               min_increment = $3,
               current_bid = NULL,
               start_at = NOW() + ($4::integer * INTERVAL '1 hour'),
               end_at = NOW() + (($4::integer + $5::integer) * INTERVAL '1 hour'),
               status = 'scheduled'
           WHERE id = $1
           RETURNING id`,
          [existing.rows[0].id, ...values.slice(1)],
        )
      : await client.query(
          `INSERT INTO auctions
             (product_id, starting_price, min_increment, current_bid,
              start_at, end_at, status)
           VALUES ($1, $2, $3, NULL,
                   NOW() + ($4::integer * INTERVAL '1 hour'),
                   NOW() + (($4::integer + $5::integer) * INTERVAL '1 hour'),
                   'scheduled')
           RETURNING id`,
          values,
        );
  }

  return result.rows[0].id;
}

async function addSampleBid(client, auctionId, bidderId, bid) {
  await client.query(
    `INSERT INTO bids (auction_id, bidder_id, amount, request_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (bidder_id, request_id) WHERE request_id IS NOT NULL
     DO UPDATE SET auction_id = EXCLUDED.auction_id,
                   amount = EXCLUDED.amount`,
    [auctionId, bidderId, bid.amount, bid.requestId],
  );
}

async function printSummary(client) {
  const result = await client.query(
    `SELECT
       (SELECT COUNT(*)::integer
        FROM users
        WHERE email = ANY($1::text[])) AS tester_users,
       (SELECT COUNT(*)::integer
        FROM products p
        JOIN users u ON u.id = p.seller_id
        WHERE u.email = ANY($1::text[])
          AND p.title LIKE 'MoBid Test Seed:%') AS fixture_products,
       (SELECT COUNT(*)::integer
        FROM auctions a
        JOIN products p ON p.id = a.product_id
        JOIN users u ON u.id = p.seller_id
        WHERE u.email = ANY($1::text[])
          AND p.title LIKE 'MoBid Test Seed:%'
          AND a.status = 'live') AS live_auctions,
       (SELECT COUNT(*)::integer
        FROM auctions a
        JOIN products p ON p.id = a.product_id
        JOIN users u ON u.id = p.seller_id
        WHERE u.email = ANY($1::text[])
          AND p.title LIKE 'MoBid Test Seed:%'
          AND a.status = 'scheduled') AS upcoming_auctions,
       (SELECT COUNT(*)::integer
        FROM products p
        JOIN users u ON u.id = p.seller_id
        WHERE u.email = ANY($1::text[])
          AND p.title LIKE 'MoBid Test Seed: Pending%') AS pending_products,
       (SELECT COUNT(*)::integer
        FROM bids
        WHERE request_id = ANY($2::uuid[])) AS sample_bids`,
    [TESTERS.map(({ email }) => email), SAMPLE_BIDS.map(({ requestId }) => requestId)],
  );
  console.log("Seed summary:", result.rows[0]);
}

async function seedTestData() {
  logDatabaseTarget();
  const password = validatePassword();

  if (!process.argv.includes("--confirm")) {
    throw new Error("No data was written. Review the target above and rerun with --confirm.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userIds = new Map();
    for (const tester of TESTERS) {
      userIds.set(tester.email, await upsertUser(client, tester, passwordHash));
    }

    const categoryIds = new Map();
    for (const name of CATEGORY_NAMES) {
      categoryIds.set(name, await ensureCategory(client, name));
    }

    const liveAuctionIds = new Map();
    for (const auction of LIVE_AUCTIONS) {
      const productId = await upsertProduct(
        client,
        auction,
        userIds,
        categoryIds,
        "published",
      );
      await upsertProductImage(client, productId, auction.image);
      liveAuctionIds.set(auction.key, await upsertAuction(client, productId, auction, "live"));
    }

    for (const auction of UPCOMING_AUCTIONS) {
      const productId = await upsertProduct(
        client,
        auction,
        userIds,
        categoryIds,
        "published",
        auction.startHours,
      );
      await upsertProductImage(client, productId, auction.image);
      await upsertAuction(client, productId, auction, "scheduled");
    }

    for (const product of PENDING_PRODUCTS) {
      const productId = await upsertProduct(
        client,
        product,
        userIds,
        categoryIds,
        "pending_review",
      );
      await upsertProductImage(client, productId, product.image);
    }

    const sampleAuctionId = liveAuctionIds.get("live-electronics");
    for (const bid of SAMPLE_BIDS) {
      await addSampleBid(client, sampleAuctionId, userIds.get(bid.bidder), bid);
    }
    await client.query(
      `UPDATE auctions
       SET current_bid = (
         SELECT CASE
           WHEN COUNT(*) = 0 THEN NULL
           ELSE GREATEST(auctions.starting_price, MAX(bids.amount))
         END
         FROM bids
         WHERE bids.auction_id = auctions.id
       )
       WHERE id = $1`,
      [sampleAuctionId],
    );

    await printSummary(client);
    await client.query("COMMIT");
    console.log("Test data seed completed.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

seedTestData()
  .catch((error) => {
    console.error(`Test data seed failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
