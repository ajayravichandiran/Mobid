import { Router } from "express";
import pool from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { getEffectiveBidRule } from "../services/effective-bid-policy.js";

const router = Router();

const conditions = ["New", "Used - Like New", "Used - Good", "Used - Fair"];
const durations = [1, 6, 12, 24, 48, 168];
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validPrice(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 9999999999.99 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 0.00001
  );
}

// Create a product for admin verification (JSON endpoint)
router.post("/", requireAuth, async (req, res) => {
  const {
    title,
    description,
    category,
    condition,
    startingPrice,
    durationHours,
  } = req.body || {};

  if (
    typeof title !== "string" ||
    title.trim().length < 3 ||
    title.trim().length > 150 ||
    typeof description !== "string" ||
    description.trim().length < 10 ||
    typeof category !== "string" ||
    !conditions.includes(condition) ||
    !validPrice(startingPrice) ||
    !durations.includes(durationHours)
  ) {
    return res.status(400).json({
      success: false,
      message: "Please provide valid product details and expected price.",
    });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const categoryResult = await client.query(
      "SELECT id FROM categories WHERE name = $1",
      [category],
    );

    if (!categoryResult.rows.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Invalid product category.",
      });
    }

    const productResult = await client.query(
      `INSERT INTO products
       (seller_id, category_id, title, description, condition, status, expected_price, duration_hours)
       VALUES ($1, $2, $3, $4, $5, 'pending_review', $6, $7)
       RETURNING *`,
      [
        req.userId,
        categoryResult.rows[0].id,
        title.trim(),
        description.trim(),
        condition,
        startingPrice,
        durationHours,
      ],
    );

    await client.query("COMMIT");

    res.status(201).json({
      success: true,
      message: "Product submitted for admin verification!",
      product: productResult.rows[0],
    });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("Product creation error:", error.message);
    res.status(500).json({
      success: false,
      message: "Failed to submit product.",
    });
  } finally {
    if (client) client.release();
  }
});

// Retrieve the current seller's products
router.get("/mine", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         p.id,
         p.title,
         p.description,
         p.condition,
         p.status,
         p.expected_price,
         p.fair_price,
         p.duration_hours,
         p.scheduled_start_at,
         p.admin_note,
         (
            SELECT pi.image_url
            FROM product_images pi
            WHERE pi.product_id = p.id
            ORDER BY pi.sort_order, pi.id
            LIMIT 1
         ) AS image_url,
         c.name AS category,
         a.id AS auction_id,
         a.starting_price,
         a.current_bid,
         a.start_at,
         a.end_at,
         a.status AS auction_status
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN LATERAL (
         SELECT *
         FROM auctions
         WHERE product_id = p.id
         ORDER BY start_at DESC
         LIMIT 1
       ) a ON TRUE
       WHERE p.seller_id = $1
       ORDER BY p.created_at DESC`,
      [req.userId],
    );

    res.json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("My products error:", error.message);
    res.status(500).json({
      success: false,
      message: "Failed to retrieve products.",
    });
  }
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 7,
    parts: 8,
  },
}).single("image");

// Upload a product with photo for admin inspection & fair-price review
router.post(
  "/publish",
  requireAuth,
  (req, res, next) => {
    upload(req, res, (error) => {
      if (error) {
        return res.status(400).json({
          success: false,
          message:
            error.code === "LIMIT_FILE_SIZE"
              ? "Image must be 5 MB or smaller."
              : "Invalid image upload.",
        });
      }
      next();
    });
  },
  async (req, res) => {
    const {
      title,
      description,
      category,
      condition,
      startingPrice,
      durationHours,
    } = req.body || {};

    const price = Number(startingPrice);
    const duration = Number(durationHours);

    if (
      typeof title !== "string" ||
      title.trim().length < 3 ||
      title.trim().length > 150 ||
      typeof description !== "string" ||
      description.trim().length < 10 ||
      typeof category !== "string" ||
      !conditions.includes(condition) ||
      !validPrice(price) ||
      !durations.includes(duration) ||
      !req.file
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid product details, expected price, and a photo.",
      });
    }

    const allowed = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    };

    let client;
    let savedFilePath;

    try {
      const detected = await fileTypeFromBuffer(req.file.buffer);
      const extension = detected ? allowed[detected.mime] : undefined;

      if (!extension) {
        return res.status(400).json({
          success: false,
          message: "Only JPG, PNG and WebP photos are allowed.",
        });
      }

      client = await pool.connect();
      await client.query("BEGIN");

      const categoryResult = await client.query(
        "SELECT id FROM categories WHERE name = $1",
        [category],
      );

      if (!categoryResult.rows.length) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          message: "Invalid product category.",
        });
      }

      const uploadDir = path.resolve("uploads", "products");
      await mkdir(uploadDir, { recursive: true });

      const filename = `${randomUUID()}.${extension}`;
      savedFilePath = path.join(uploadDir, filename);

      await writeFile(savedFilePath, req.file.buffer, { flag: "wx" });
      const imageUrl = `/uploads/products/${filename}`;

      const productResult = await client.query(
        `INSERT INTO products
         (seller_id, category_id, title, description, condition, status, expected_price, duration_hours)
         VALUES ($1, $2, $3, $4, $5, 'pending_review', $6, $7)
         RETURNING *`,
        [
          req.userId,
          categoryResult.rows[0].id,
          title.trim(),
          description.trim(),
          condition,
          price,
          duration,
        ],
      );

      const product = productResult.rows[0];

      await client.query(
        `INSERT INTO product_images (product_id, image_url, sort_order)
         VALUES ($1, $2, 0)`,
        [product.id, imageUrl],
      );

      await client.query("COMMIT");

      res.status(201).json({
        success: true,
        message: "Product submitted! An admin will inspect it and propose a fair starting price.",
        product,
        imageUrl,
      });
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      if (savedFilePath) await unlink(savedFilePath).catch(() => {});
      console.error("Publish error:", error.message);
      res.status(500).json({
        success: false,
        message: "Failed to submit product.",
      });
    } finally {
      if (client) client.release();
    }
  },
);

// Seller approves the admin's proposed fair price -> creates Upcoming ('scheduled') auction
router.post("/:id/approve-price", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) {
    return res.status(400).json({ success: false, message: "Invalid product ID." });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const prodRes = await client.query(
      `SELECT id, seller_id, status, fair_price, duration_hours, scheduled_start_at
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );

    if (!prodRes.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Product not found." });
    }

    const product = prodRes.rows[0];
    if (product.seller_id !== req.userId) {
      await client.query("ROLLBACK");
      return res.status(403).json({ success: false, message: "Not authorized." });
    }

    if (
      product.status !== "price_approval_pending" ||
      !product.fair_price ||
      !product.scheduled_start_at
    ) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        success: false,
        message: "This product is not awaiting fair-price approval.",
      });
    }

    const fairPriceNum = Number(product.fair_price);
    const { minimumIncrement: platformIncrement } = await getEffectiveBidRule(
      client,
      { startingPrice: fairPriceNum },
    );

    await client.query(
      `UPDATE products SET status = 'published' WHERE id = $1`,
      [id],
    );

    // Ensure scheduled start is at least 5 minutes in the future if seller took time to approve
    const auctionRes = await client.query(
      `INSERT INTO auctions
         (product_id, starting_price, min_increment, start_at, end_at, status)
       VALUES (
         $1,
         $2,
         $3,
         GREATEST($4::timestamptz, NOW() + INTERVAL '5 minutes'),
         GREATEST($4::timestamptz, NOW() + INTERVAL '5 minutes') + ($5::integer * INTERVAL '1 hour'),
         'scheduled'
       )
       RETURNING *`,
      [
        id,
        product.fair_price,
        platformIncrement,
        product.scheduled_start_at,
        product.duration_hours || 24,
      ],
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      message: "Fair price approved! Your auction is now listed under Upcoming Auctions.",
      auction: auctionRes.rows[0],
    });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("Approve fair price error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not approve fair price.",
    });
  } finally {
    if (client) client.release();
  }
});

// Seller declines the admin's proposed fair price
router.post("/:id/reject-price", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) {
    return res.status(400).json({ success: false, message: "Invalid product ID." });
  }

  try {
    const result = await pool.query(
      `UPDATE products
       SET status = 'rejected'
       WHERE id = $1
         AND seller_id = $2
         AND status = 'price_approval_pending'
       RETURNING id`,
      [id, req.userId],
    );

    if (!result.rows.length) {
      return res.status(409).json({
        success: false,
        message: "Product is not awaiting price approval.",
      });
    }

    return res.json({
      success: true,
      message: "Fair price offer declined.",
    });
  } catch (error) {
    console.error("Reject fair price error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not decline offer.",
    });
  }
});

export default router;