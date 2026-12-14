import { Router } from "express";
import pool from "../db.js";

const router = Router();

router.get("/categories", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, name FROM categories ORDER BY name",
    );

    res.json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("Categories error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to fetch categories",
    });
  }
});

// Listing prices use the same current-bid/starting-price fallback as auction cards.
const sorts = Object.freeze({
  ending_soon: "end_at ASC, id ASC",
  newest: "start_at DESC, id ASC",
  lowest_price: "listing_price ASC, id ASC",
  highest_price: "listing_price DESC, id ASC",
});
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get("/auctions", async (req, res) => {
  const query = req.query ?? {};
  const allowed = new Set(["search", "category", "minPrice", "maxPrice", "sort", "page", "limit", "status"]);  
  const statusFilter = query.status ?? "live";
  if (!["live", "upcoming", "all"].includes(statusFilter)) return invalid();
  const invalid = () => res.status(400).json({ success: false, message: "Invalid auction search parameters." });
  if (Object.keys(query).some(key => !allowed.has(key) || typeof query[key] !== "string")) return invalid();
  const search = (query.search ?? "").trim();
  const category = query.category;
  const sort = query.sort ?? "ending_soon";
  const integer = (value, fallback, max) => {
    if (value === undefined) return fallback;
    if (!/^[1-9]\d*$/.test(value)) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number <= max ? number : null;
  };
  const price = value => {
    if (value === undefined) return undefined;
    if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value)) return null;
    return Number(value);
  };
  const page = integer(query.page, 1, 1000000);
  const limit = integer(query.limit, 50, 100);
  const minPrice = price(query.minPrice);
  const maxPrice = price(query.maxPrice);
  if (search.length > 200 || (category !== undefined && !uuidPattern.test(category)) ||
      !Object.hasOwn(sorts, sort) || page === null || limit === null ||
      minPrice === null || maxPrice === null ||
      (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice)) return invalid();

  const values = [];
  
  if (!["live", "upcoming", "all"].includes(statusFilter)) return invalid();
  const conditions = ["p.status = 'published'"];
  if (statusFilter === "upcoming") {
    conditions.push("a.status = 'scheduled'", "a.start_at > NOW()");
  } else if (statusFilter === "all") {
    conditions.push(
      "((a.status = 'live' AND a.start_at <= NOW() AND a.end_at > NOW()) OR (a.status = 'scheduled' AND a.start_at > NOW()))",
    );
  } else {
    conditions.push("a.status = 'live'", "a.start_at <= NOW()", "a.end_at > NOW()");
  }
  const bind = value => { values.push(value); return `$${values.length}`; };
  if (search) {
    const term = bind(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
    conditions.push(`(p.title ILIKE ${term} OR p.description ILIKE ${term} OR c.name ILIKE ${term})`);
  }
  if (category) conditions.push(`p.category_id = ${bind(category)}`);
  if (minPrice !== undefined) conditions.push(`COALESCE(a.current_bid, a.starting_price) >= ${bind(minPrice)}`);
  if (maxPrice !== undefined) conditions.push(`COALESCE(a.current_bid, a.starting_price) <= ${bind(maxPrice)}`);
  const limitParam = bind(limit);
  const offsetParam = bind((page - 1) * limit);
  try {
    const result = await pool.query(`
      WITH filtered AS (
        SELECT a.id, p.title, p.description, p.condition, c.name AS category,
          a.starting_price, a.current_bid, a.min_increment, a.start_at, a.end_at, a.status,
          ar.winning_amount, (ar.winner_id IS NOT NULL) AS has_winner, ar.closed_at,
          COALESCE(a.current_bid, a.starting_price) AS listing_price,
          (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order, pi.id LIMIT 1) AS image_url,
          (SELECT COUNT(*)::integer FROM bids b WHERE b.auction_id = a.id) AS bid_count
        FROM auctions a
        JOIN products p ON p.id = a.product_id
        JOIN categories c ON c.id = p.category_id
        LEFT JOIN auction_results ar ON ar.auction_id = a.id
        WHERE ${conditions.join(" AND ")}
      ), page_rows AS (
        SELECT * FROM filtered ORDER BY ${sorts[sort]} LIMIT ${limitParam} OFFSET ${offsetParam}
      )
      SELECT totals.total, page_rows.* FROM (SELECT COUNT(*)::integer AS total FROM filtered) totals
      LEFT JOIN page_rows ON true ORDER BY ${sorts[sort]}
    `, values);
    const total = result.rows[0].total;
    const data = result.rows.filter(row => row.id !== null).map(({ total: _total, listing_price: _price, ...row }) => row);
    res.json({ success: true, count: data.length, data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("Auctions error:", error.message);
    res.status(500).json({ success: false, message: "Failed to fetch auctions" });
  }
  
});


router.get("/auctions/:id", async (req, res) => {
  const { id } = req.params;

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid auction ID.",
    });
  }

  try {
    const result = await pool.query(
      `
      SELECT
        a.id,
        p.seller_id,
        u.name AS seller_name,
        p.title,
        p.description,
        p.condition,
        c.name AS category,
        a.starting_price,
        a.current_bid,
        a.min_increment,
        a.start_at,
        a.end_at,
        a.status,
        ar.winning_amount,
        (ar.winner_id IS NOT NULL) AS has_winner,
        ar.closed_at,
        (
          SELECT pi.image_url
          FROM product_images pi
          WHERE pi.product_id = p.id
          ORDER BY pi.sort_order, pi.id
          LIMIT 1
        ) AS image_url,
        (
          SELECT COUNT(*)::integer
          FROM bids b
          WHERE b.auction_id = a.id
        ) AS bid_count
      FROM auctions a
      JOIN products p ON p.id = a.product_id
      JOIN users u ON u.id = p.seller_id
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN auction_results ar ON ar.auction_id = a.id
      WHERE a.id = $1
        AND p.status = 'published'
    `,
      [id],
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: "Auction not found.",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    console.error("Auction details error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to load auction.",
    });
  }
});

export default router;
