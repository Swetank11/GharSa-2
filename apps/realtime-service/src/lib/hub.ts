import { WebSocket } from "ws";

export interface AuthenticatedClient {
  userId: string;
  role: string;
}

export interface DomainEvent {
  eventId: string;
  type: string;
  source: string;
  occurredAt: string;
  data: Record<string, unknown>;
}

interface OrderParticipants {
  buyerId: string | null;
  sellerId: string | null;
  riderId: string | null;
}

const clients = new Map<WebSocket, AuthenticatedClient>();
const userSockets = new Map<string, Set<WebSocket>>();
const riderSockets = new Set<WebSocket>();

// Caches buyerId/sellerId/riderId from order.* events so delivery.* events reach the buyer too
const orderParticipants = new Map<string, OrderParticipants>();
const cleanupTimers = new Map<string, NodeJS.Timeout>();

const CLOSED_ORDER_STATUSES = new Set(["DELIVERED", "CANCELLED"]);
const CLEANUP_DELAY_MS = 5 * 60_000;

const asNonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const sendJson = (ws: WebSocket, payload: unknown) => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
};

export const registerClient = (ws: WebSocket, client: AuthenticatedClient) => {
  clients.set(ws, client);

  let sockets = userSockets.get(client.userId);
  if (!sockets) {
    sockets = new Set<WebSocket>();
    userSockets.set(client.userId, sockets);
  }
  sockets.add(ws);

  if (client.role === "RIDER") {
    riderSockets.add(ws);
  }

  sendJson(ws, {
    type: "connected",
    userId: client.userId,
    role: client.role,
  });
};

export const unregisterClient = (ws: WebSocket) => {
  const client = clients.get(ws);
  if (!client) return;

  clients.delete(ws);
  riderSockets.delete(ws);

  const sockets = userSockets.get(client.userId);
  if (sockets) {
    sockets.delete(ws);
    if (sockets.size === 0) {
      userSockets.delete(client.userId);
    }
  }
};

const addUserSockets = (targets: Set<WebSocket>, userId: string | null) => {
  if (!userId) return;
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  for (const ws of sockets) {
    targets.add(ws);
  }
};

const updateParticipantCache = (data: Record<string, unknown>) => {
  const orderId = asNonEmptyString(data.orderId);
  if (!orderId) return;

  const existing = orderParticipants.get(orderId) ?? {
    buyerId: null,
    sellerId: null,
    riderId: null,
  };

  orderParticipants.set(orderId, {
    buyerId: asNonEmptyString(data.buyerId) ?? existing.buyerId,
    sellerId: asNonEmptyString(data.sellerId) ?? existing.sellerId,
    riderId: asNonEmptyString(data.riderId) ?? existing.riderId,
  });

  const existingTimer = cleanupTimers.get(orderId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    cleanupTimers.delete(orderId);
  }

  const status = asNonEmptyString(data.status);
  if (status && CLOSED_ORDER_STATUSES.has(status)) {
    const timer = setTimeout(() => {
      orderParticipants.delete(orderId);
      cleanupTimers.delete(orderId);
    }, CLEANUP_DELAY_MS);
    timer.unref();
    cleanupTimers.set(orderId, timer);
  }
};

export const routeDomainEvent = (event: DomainEvent) => {
  const data = event.data ?? {};
  const orderId = asNonEmptyString(data.orderId);
  const targets = new Set<WebSocket>();

  if (event.type.startsWith("order.")) {
    updateParticipantCache(data);
    addUserSockets(targets, asNonEmptyString(data.buyerId));
    addUserSockets(targets, asNonEmptyString(data.sellerId));
    addUserSockets(targets, asNonEmptyString(data.riderId));
  } else if (event.type === "delivery.available") {
    addUserSockets(targets, asNonEmptyString(data.sellerId));
    for (const ws of riderSockets) {
      targets.add(ws);
    }
  } else if (event.type.startsWith("delivery.")) {
    const cached = orderId ? orderParticipants.get(orderId) : undefined;
    addUserSockets(targets, cached?.buyerId ?? null);
    addUserSockets(targets, asNonEmptyString(data.sellerId) ?? cached?.sellerId ?? null);
    addUserSockets(targets, asNonEmptyString(data.riderId) ?? cached?.riderId ?? null);
  }

  for (const ws of targets) {
    sendJson(ws, event);
  }
};

export const getStats = () => ({
  connectedSockets: clients.size,
  connectedUsers: userSockets.size,
  connectedRiders: riderSockets.size,
  cachedOrders: orderParticipants.size,
});