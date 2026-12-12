import { Router } from "express";
import pool from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { calculateBidRule } from "../services/bid-increment-policy.js";

const router = Router();

const conditions = ["New", "Used - Like New", "Used - Good", "Used - Fair"];

const durations = [1, 6, 12, 24, 48, 168];

function validPrice(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 9999999999.99 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 0.00001
  );
}

// Create a product and its auction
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
      message: "Please provide valid product and auction details.",
    });
  }

  let client;

  try {
    const { minimumIncrement: platformIncrement } = calculateBidRule({
      startingPrice,
    });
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
       (seller_id, category_id, title, description, condition, status)
       VALUES ($1, $2, $3, $4, $5, 'published')
       RETURNING *`,
      [
        req.userId,
        categoryResult.rows[0].id,
        title.trim(),
        description.trim(),
        condition,
      ],
    );

    const product = productResult.rows[0];

    const auctionResult = await client.query(
      `INSERT INTO auctions
       (product_id, starting_price, min_increment,
        start_at, end_at, status)
       VALUES
       ($1, $2, $3, NOW(),
        NOW() + ($4::integer * INTERVAL '1 hour'), 'live')
       RETURNING *`,
      [product.id, startingPrice, platformIncrement, durationHours],
    );

    await client.query("COMMIT");

    res.status(201).json({
      success: true,
      message: "Product and auction created successfully!",
      product,
      auction: auctionResult.rows[0],
    });
  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error("Product creation error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to create product.",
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
        message: "Please provide valid product details and a photo.",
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
      const { minimumIncrement: platformIncrement } = calculateBidRule({
        startingPrice: price,
      });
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

      await writeFile(savedFilePath, req.file.buffer, {
        flag: "wx",
      });

      const imageUrl = `/uploads/products/${filename}`;

      const productResult = await client.query(
        `INSERT INTO products
       (seller_id, category_id, title,
        description, condition, status)
       VALUES ($1, $2, $3, $4, $5, 'published')
       RETURNING *`,
        [
          req.userId,
          categoryResult.rows[0].id,
          title.trim(),
          description.trim(),
          condition,
        ],
      );

      const product = productResult.rows[0];

      await client.query(
        `INSERT INTO product_images
       (product_id, image_url, sort_order)
       VALUES ($1, $2, 0)`,
        [product.id, imageUrl],
      );

      const auctionResult = await client.query(
        `INSERT INTO auctions
       (product_id, starting_price, min_increment,
        start_at, end_at, status)
       VALUES (
         $1, $2, $3, NOW(),
         NOW() + ($4::integer * INTERVAL '1 hour'),
         'live'
       )
       RETURNING *`,
        [product.id, price, platformIncrement, duration],
      );

      await client.query("COMMIT");

      res.status(201).json({
        success: true,
        message: "Auction published successfully!",
        product,
        imageUrl,
        auction: auctionResult.rows[0],
      });
    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      if (savedFilePath) {
        await unlink(savedFilePath).catch(() => {});
      }

      console.error("Publish error:", error.message);

      res.status(500).json({
        success: false,
        message: "Failed to publish auction.",
      });
    } finally {
      if (client) client.release();
    }
  },
);

export default router;
