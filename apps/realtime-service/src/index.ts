import "dotenv/config";
import http, { IncomingMessage } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { WebSocketServer, WebSocket } from "ws";
import {
  AuthenticatedClient,
  getStats,
  registerClient,
  unregisterClient,
} from "./lib/hub.js";
import { connectRabbitConsumer } from "./lib/rabbitmq.js";

const app = express();
const PORT = process.env.PORT || 4005;
const HEARTBEAT_MS = 30_000;

app.get("/health", (_req, res) => {
  res.json({ service: "realtime-service", status: "ok", ...getStats() });
});

const parseTokenFromCookie = (cookieHeader?: string): string | null => {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === "token" && rest.length > 0) {
      const value = rest.join("=").trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }
  return null;
};

const extractToken = (req: IncomingMessage): string | null => {
  const cookieToken = parseTokenFromCookie(req.headers.cookie);
  if (cookieToken) return cookieToken;

  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }

  return null;
};

const verifyUpgradeClient = (req: IncomingMessage): AuthenticatedClient | null => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error("[realtime-service] JWT_SECRET is not configured");
    return null;
  }

  const token = extractToken(req);
  if (!token) {
    console.warn("[realtime-service] WS upgrade rejected: no token found in cookie/header");
    return null;
  }

  try {
    const decoded = jwt.verify(token, secret);
    if (typeof decoded !== "object" || decoded === null) return null;

    const payload = decoded as Record<string, unknown>;
    const rawUserId = payload.userId ?? payload.id ?? payload.sub;
    const rawRole = payload.role;

    if (typeof rawUserId !== "string" || !rawUserId.trim()) {
      console.warn("[realtime-service] WS upgrade rejected: missing userId in JWT payload");
      return null;
    }
    if (typeof rawRole !== "string" || !rawRole.trim()) {
      console.warn("[realtime-service] WS upgrade rejected: missing role in JWT payload");
      return null;
    }

    return {
      userId: rawUserId.trim(),
      role: rawRole.trim().toUpperCase(),
    };
  } catch (err) {
    console.warn("[realtime-service] WS upgrade rejected: JWT verify failed:", err);
    return null;
  }
};

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const aliveMap = new WeakMap<WebSocket, boolean>();

wss.on("connection", (ws: WebSocket, _req: IncomingMessage, client: AuthenticatedClient) => {
  aliveMap.set(ws, true);
  registerClient(ws, client);
  console.log(`[realtime-service] Client connected: ${client.userId} (${client.role})`);

  ws.on("pong", () => {
    aliveMap.set(ws, true);
  });

  ws.on("error", (err) => {
    console.error(`[realtime-service] Socket error (${client.userId}):`, err);
  });

  ws.on("close", () => {
    unregisterClient(ws);
    console.log(`[realtime-service] Client disconnected: ${client.userId}`);
  });
});

server.on("upgrade", (req, socket, head) => {
  const { pathname } = new URL(req.url || "/", "http://localhost");
  console.log(
    `[realtime-service] WS upgrade hit: ${req.url} | cookie: ${req.headers.cookie ? "present" : "missing"}`
  );

  if (pathname !== "/ws") {
    socket.destroy();
    return;
  }

  const client = verifyUpgradeClient(req);
  if (!client) {
    socket.write(
      "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\nUnauthorized"
    );
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req, client);
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (aliveMap.get(ws) === false) {
      ws.terminate();
      continue;
    }
    aliveMap.set(ws, false);
    ws.ping();
  }
}, HEARTBEAT_MS);
heartbeat.unref();

const start = async () => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not set in .env");
  }

  await connectRabbitConsumer();

  server.listen(PORT, () => {
    console.log(`Realtime Service running on port ${PORT} (ws path: /ws)`);
  });
};

start().catch((err) => {
  console.error("Failed to start Realtime Service:", err);
  process.exit(1);
});