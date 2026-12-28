import bcrypt from "bcryptjs";
import pool from "../src/db.js";

async function seedLiveAuction() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const sellerEmail = "live-seller@bidmob.local";
    const sellerPassword = "LiveSeller!2026";
    const passwordHash = await bcrypt.hash(sellerPassword, 12);

    let seller = await client.query(
      `SELECT id FROM users WHERE email = $1`,
      [sellerEmail],
    );

    if (!seller.rows.length) {
      seller = await client.query(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'user')
         RETURNING id`,
        ["Live Auction Seller", sellerEmail, passwordHash],
      );
    }

    let category = await client.query(
      `SELECT id FROM categories WHERE name = $1`,
      ["Live Auction Test"],
    );

    if (!category.rows.length) {
      category = await client.query(
        `INSERT INTO categories (name)
         VALUES ($1)
         RETURNING id`,
        ["Live Auction Test"],
      );
    }

    const product = await client.query(
      `INSERT INTO products
         (seller_id, category_id, title, description, condition, status)
       VALUES ($1, $2, $3, $4, 'New', 'published')
       RETURNING id`,
      [
        seller.rows[0].id,
        category.rows[0].id,
        "Seeded Live Auction Item",
        "A live auction item created by the reusable seed script.",
      ],
    );

    const auction = await client.query(
      `INSERT INTO auctions
         (product_id, starting_price, min_increment, current_bid, start_at, end_at, status)
       VALUES ($1, 100.00, 10.00, NULL, NOW() - INTERVAL '1 minute',
               NOW() + INTERVAL '24 hours', 'live')
       RETURNING id`,
      [product.rows[0].id],
    );

    await client.query("COMMIT");
    console.log(auction.rows[0].id);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

seedLiveAuction()
  .catch((error) => {
    console.error(`Live auction seed failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
