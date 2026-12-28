import marketplaceRoutes from "./routes/marketplace.routes.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import "dotenv/config";
import pool from "./db.js";
import authRoutes from "./routes/auth.routes.js";
import productRoutes from "./routes/product.routes.js";
import path from "node:path";
import { createServer } from "node:http";
import { Server } from "socket.io";
import bidRoutes from "./routes/bid.routes.js";
import { startAuctionCloser } from "./services/auction-closer.js";
import myBidsRoutes from "./routes/my-bids.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import jwt from "jsonwebtoken";
import sellerDashboardRoutes from './routes/seller-dashboard.routes.js';
import orderRoutes from './routes/order.routes.js';
import paymentRoutes from './routes/payment.routes.js';
import { handleRazorpayWebhook } from './routes/razorpay-webhook.js';
import sellerStorefrontRoutes from './routes/seller-storefront.routes.js';
import watchlistRoutes from './routes/watchlist.routes.js';
import {
  startWatchlistReminderWorker
} from './jobs/watchlist-reminders.js';
import bidPolicyAdminRoutes from "./routes/bid-policy-admin.routes.js";
import adminRoutes from './routes/admin.routes.js';
import { resolveAllowedOrigins } from "./config/cors.js";
import { validateProductionConfig } from "./config/production-config.js";

const allowedOrigins = resolveAllowedOrigins();
const app = express();

if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
  },
});

app.set("io", io);

io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token;

  if (typeof token !== "string" || !token) {
    return next();
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "bidmob",
    });

    if (typeof payload === "string" || typeof payload.sub !== "string") {
      return next();
    }

    const result = await pool.query("SELECT id FROM users WHERE id = $1", [
      payload.sub,
    ]);

    if (result.rows.length) {
      socket.data.userId = result.rows[0].id;
      socket.data.expiresAt = payload.exp * 1000;
    }
  } catch {
    // Invalid sessions may view public auctions
    // but will not join private notification rooms.
  }

  next();
});

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

io.on("connection", (socket) => {
  let expiryTimer = null;

  if (socket.data.userId) {
    const room = `user:${socket.data.userId}`;

    socket.join(room);

    expiryTimer = setTimeout(
      () => {
        socket.leave(room);
      },
      Math.max(0, socket.data.expiresAt - Date.now()),
    );
  }

  socket.on("disconnect", () => {
    if (expiryTimer) clearTimeout(expiryTimer);
  });

  console.log("Auction viewer connected:", socket.id);

  socket.on("auction:join", (auctionId) => {
    if (typeof auctionId !== "string") return;
    if (!uuidPattern.test(auctionId)) return;

    socket.join(`auction:${auctionId}`);
  });

  socket.on("auction:leave", (auctionId) => {
    if (typeof auctionId !== "string") return;
    if (!uuidPattern.test(auctionId)) return;

    socket.leave(`auction:${auctionId}`);
  });

  socket.on("disconnect", () => {
    console.log("Auction viewer disconnected:", socket.id);
  });
});

const PORT = Number(process.env.PORT || 5000);

app.use(
  cors({
    origin: allowedOrigins,
  }),
);

app.post(
  '/api/payments/webhooks/razorpay',
  express.raw({
    type: 'application/json',
    limit: '256kb'
  }),
  handleRazorpayWebhook
);

app.use(express.json());



app.use(
  "/uploads",
  express.static(path.resolve("uploads"), {
    index: false,
    dotfiles: "deny",
  }),
);
app.use('/api/sellers', sellerStorefrontRoutes);
app.use('/api/watchlist', watchlistRoutes);
app.use(
  "/api/admin/bid-increment-policies",
  bidPolicyAdminRoutes
);
app.use('/api/admin', adminRoutes);
app.use("/api", marketplaceRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/auctions", bidRoutes);
app.use("/api/users/me", myBidsRoutes);
app.use("/api/notifications", notificationRoutes);
app.use('/api/seller', sellerDashboardRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);

app.get("/", (req, res) => {
  res.send("BidMob Backend is Running!");
});

async function healthCheck(req, res) {
  try {
    const result = await pool.query("SELECT current_database() AS database");

    res.json({
      success: true,
      status: "ok",
      service: "bidmob-api",
      message: "BidMob API and PostgreSQL connected!",
      database: result.rows[0].database,
    });
  } catch (error) {
    console.error("Database error:", error.message);

    res.status(503).json({
      success: false,
      status: "unavailable",
      message: "Database connection failed",
    });
  }
}

app.get(["/health", "/api/health"], healthCheck);

let stopWatchlistReminderWorker = () => {};
let stopAuctionCloser = () => {};
let shuttingDown = false;

async function startServer() {
  try {
    validateProductionConfig(process.env);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
    return;
  }

  if (
    !process.env.JWT_SECRET ||
    Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32
  ) {
    console.error("A strong JWT_SECRET is required.");
    process.exit(1);
  }
  try {
    await pool.query("SELECT 1");

    httpServer.listen(PORT, () => {

      console.log(`BidMob server running at http://localhost:${PORT}`);

      console.log("PostgreSQL connected successfully!");

      stopWatchlistReminderWorker = startWatchlistReminderWorker(io);
      stopAuctionCloser = startAuctionCloser(io);
    });
  } catch (error) {
    console.error("PostgreSQL connection failed:", error.message);
    process.exit(1);
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down gracefully.`);

  stopWatchlistReminderWorker();
  stopAuctionCloser();

  const timeout = setTimeout(() => {
    console.error("Graceful shutdown timed out.");
    process.exit(1);
  }, 15_000);

  let shutdownError;
  try {
    // Socket.IO closes its attached HTTP server and connected clients.
    await io.close();
  } catch (error) {
    shutdownError = error;
  }

  try {
    await pool.end();
  } catch (error) {
    if (!shutdownError) shutdownError = error;
  }

  clearTimeout(timeout);
  if (shutdownError) {
    console.error("Graceful shutdown failed:", shutdownError.message);
    process.exitCode = 1;
    return;
  }

  console.log("HTTP, Socket.IO, and PostgreSQL connections closed.");
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

startServer();
