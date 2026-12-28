import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";

const baseUrl = process.env.API_URL || "http://127.0.0.1:5000";
const unique = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const email = `socket-buyer-${unique}@example.com`;
const password = `SocketBuyer#${unique}`;

async function api(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${path} failed (${response.status}): ${body.message || "Unknown error"}`);
  }
  return body;
}

async function waitForEvent(socket, eventName, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${eventName}`)), timeoutMs);
    socket.once(eventName, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function connectViewer(token) {
  return io(baseUrl, {
    transports: ["websocket", "polling"],
    auth: { token },
  });
}

async function main() {
  await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      name: "Socket Test Buyer",
      email,
      password,
    }),
  });

  const login = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const token = login.token;

  const catalog = await api("/api/auctions?status=live&sort=newest&limit=100");
  const auctions = catalog.data || catalog;
  if (!Array.isArray(auctions) || auctions.length === 0) {
    throw new Error("No live auction found. Run npm run seed:live first.");
  }

  const auction = auctions[0];
  const auctionId = auction.id;

  const rule = await api(`/api/auctions/${auctionId}/bid-rule`);
  const bidAmount = String(rule.minimumBid);
  const viewers = [connectViewer(token), connectViewer(token)];

  try {
    await Promise.all(viewers.map((socket) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Socket viewer connection timed out")), 5000);
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.emit("auction:join", auctionId);
        resolve();
      });
      socket.once("connect_error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    })));

    await new Promise((resolve) => setTimeout(resolve, 150));
    const eventPromises = viewers.map((socket) => waitForEvent(socket, "auction:bid"));

    await api(`/api/auctions/${auctionId}/bids`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ requestId: randomUUID(), amount: bidAmount }),
    });

    const events = await Promise.all(eventPromises);
    for (const event of events) {
      if (event.auctionId !== auctionId) {
        throw new Error(`Received bid for wrong auction: ${event.auctionId}`);
      }
      if (String(event.currentBid) !== String(bidAmount)) {
        throw new Error(`Expected bid ${bidAmount}, received ${event.currentBid}`);
      }
    }

    console.log(`Socket.IO bid broadcast verified for auction ${auctionId}: ${bidAmount}`);
  } finally {
    for (const socket of viewers) socket.disconnect();
  }
}

main().catch((error) => {
  console.error(`Socket bid verification failed: ${error.message}`);
  process.exitCode = 1;
});
