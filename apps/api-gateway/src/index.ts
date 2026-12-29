import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { createProxyMiddleware } from "http-proxy-middleware";
import { requireAuth } from "./middleware/auth.middleware.js";

const app = express();
const PORT = process.env.PORT || 4000;
const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || "http://localhost:4001";
const CATALOG_SERVICE_URL = process.env.CATALOG_SERVICE_URL || "http://localhost:4002";
const ORDER_SERVICE_URL = process.env.ORDER_SERVICE_URL || "http://localhost:4003";
const DELIVERY_SERVICE_URL = process.env.DELIVERY_SERVICE_URL || "http://localhost:4004";
const REALTIME_SERVICE_URL = process.env.REALTIME_SERVICE_URL || "http://localhost:4005";

const allowedOrigins = [
  "http://localhost:3000",
  "https://gharsaweb.vercel.app",
  ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : []),
];

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(cookieParser());

// Strip client-supplied identity headers so nobody can spoof them
app.use((req, _res, next) => {
  delete req.headers["x-user-id"];
  delete req.headers["x-user-email"];
  delete req.headers["x-user-role"];
  next();
});

// Public gateway health check
app.get("/health", (_req, res) => {
  res.json({ service: "api-gateway", status: "ok" });
});

// Protected routes (verify JWT before the proxy forwards them)
app.get("/api/auth/me", requireAuth);
app.patch("/api/auth/role", requireAuth);
app.post("/api/catalog/items", requireAuth);
app.patch("/api/catalog/items/:id", requireAuth);
app.delete("/api/catalog/items/:id", requireAuth);
app.use("/api/orders", requireAuth);
app.use("/api/deliveries", requireAuth);

// Forward /api/auth/* to auth-service
app.use(
  createProxyMiddleware({
    pathFilter: "/api/auth",
    target: AUTH_SERVICE_URL,
    changeOrigin: true,
  })
);

// Forward /api/catalog/* to catalog-service
app.use(
  createProxyMiddleware({
    pathFilter: "/api/catalog",
    target: CATALOG_SERVICE_URL,
    changeOrigin: true,
  })
);

// Forward /api/orders/* to order-service
app.use(
  createProxyMiddleware({
    pathFilter: "/api/orders",
    target: ORDER_SERVICE_URL,
    changeOrigin: true,
  })
);

// Forward /api/deliveries/* to delivery-service
app.use(
  createProxyMiddleware({
    pathFilter: "/api/deliveries",
    target: DELIVERY_SERVICE_URL,
    changeOrigin: true,
  })
);

// Forward /ws (WebSocket upgrades) to realtime-service
const wsProxy = createProxyMiddleware({
  pathFilter: "/ws",
  target: REALTIME_SERVICE_URL,
  changeOrigin: true,
  ws: true,
});
app.use(wsProxy);

const server = app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});

server.on("upgrade", wsProxy.upgrade);