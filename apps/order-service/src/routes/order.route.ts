import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Order, OrderStatus, IOrderItem } from "../models/order.js";

const router = Router();

interface StockRequestItem {
  itemId: string;
  quantity: number;
}

interface ReservedItemSnapshot {
  itemId: string;
  sellerId: string;
  name: string;
  foodType: string;
  unit: string;
  servingSize: number;
  unitPrice: number;
  quantity: number;
  remainingStock: number;
}

class CatalogServiceError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "CatalogServiceError";
  }
}

type OrderActorRole = "BUYER" | "SELLER";

// Allowed status transitions per role (RIDER transitions are handled via delivery-service)
const STATUS_TRANSITIONS: Record<
  OrderActorRole,
  Partial<Record<OrderStatus, OrderStatus[]>>
> = {
  BUYER: {
    [OrderStatus.PENDING]: [OrderStatus.CANCELLED],
  },
  SELLER: {
    [OrderStatus.PENDING]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
    [OrderStatus.CONFIRMED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
    [OrderStatus.PREPARING]: [OrderStatus.READY_FOR_PICKUP],
  },
};

const roundMoney = (amount: number) => Math.round(amount * 100) / 100;

const getCatalogServiceUrl = () =>
  process.env.CATALOG_SERVICE_URL || "http://localhost:4002";

const getDeliveryServiceUrl = () =>
  process.env.DELIVERY_SERVICE_URL || "http://localhost:4004";

const getInternalKey = (): string => {
  const internalKey = process.env.INTERNAL_SERVICE_KEY;
  if (!internalKey) {
    throw new Error("INTERNAL_SERVICE_KEY is not configured");
  }
  return internalKey;
};

const reserveCatalogStock = async (
  items: StockRequestItem[]
): Promise<ReservedItemSnapshot[]> => {
  const res = await fetch(`${getCatalogServiceUrl()}/internal/stock/reserve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-internal-key": getInternalKey(),
    },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new CatalogServiceError(
      res.status,
      data?.message || `Catalog service responded with ${res.status}`
    );
  }

  const data = (await res.json()) as { items?: ReservedItemSnapshot[] };
  if (!Array.isArray(data.items)) {
    throw new Error("Invalid response from catalog stock reserve endpoint");
  }

  return data.items;
};

const releaseCatalogStock = async (
  items: StockRequestItem[]
): Promise<void> => {
  const res = await fetch(`${getCatalogServiceUrl()}/internal/stock/release`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-internal-key": getInternalKey(),
    },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new Error(
      `Catalog stock release failed (${res.status}): ${data?.message || "unknown error"}`
    );
  }
};

const createDeliveryJob = async (payload: {
  orderId: string;
  sellerId: string;
  pickupAddress: string;
  deliveryAddress: string;
  notes: string;
  itemCount: number;
}): Promise<Record<string, unknown>> => {
  const res = await fetch(`${getDeliveryServiceUrl()}/internal/deliveries`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-internal-key": getInternalKey(),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new Error(
      `Delivery service responded with ${res.status}: ${errorText || "unknown error"}`
    );
  }

  const data = (await res.json()) as { delivery: Record<string, unknown> };
  return data.delivery;
};

// Every order route requires verified identity headers from api-gateway
const requireUser = (req: Request, res: Response, next: NextFunction) => {
  const userId = req.headers["x-user-id"];
  const userRole = req.headers["x-user-role"];

  if (
    !userId ||
    typeof userId !== "string" ||
    !userRole ||
    typeof userRole !== "string"
  ) {
    res.status(401).json({ message: "Unauthorized: Missing user context" });
    return;
  }

  next();
};

router.use(requireUser);

// 1. Place a new order (BUYER only — atomically reserves stock in catalog-service)
router.post("/", async (req: Request, res: Response) => {
  try {
    const buyerId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    if (userRole !== "BUYER") {
      return res
        .status(403)
        .json({ message: "Forbidden: Only buyers can place orders" });
    }

    const { items, deliveryAddress, notes } = req.body ?? {};

    if (typeof deliveryAddress !== "string" || !deliveryAddress.trim()) {
      return res.status(400).json({ message: "deliveryAddress is required" });
    }

    if (notes !== undefined && typeof notes !== "string") {
      return res.status(400).json({ message: "notes must be a string" });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res
        .status(400)
        .json({ message: "items must be a non-empty array" });
    }

    // Validate entries and merge duplicate itemIds so stock checks can't be bypassed
    const requestedQuantities = new Map<string, number>();
    for (const entry of items) {
      if (!entry || typeof entry !== "object") {
        return res
          .status(400)
          .json({ message: "Each item entry must be an object" });
      }

      const { itemId, quantity } = entry as {
        itemId?: unknown;
        quantity?: unknown;
      };

      if (
        typeof itemId !== "string" ||
        !mongoose.isObjectIdOrHexString(itemId)
      ) {
        return res
          .status(400)
          .json({ message: `Invalid itemId: ${String(itemId)}` });
      }

      if (
        typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1
      ) {
        return res
          .status(400)
          .json({ message: "quantity must be a whole number >= 1" });
      }

      requestedQuantities.set(
        itemId,
        (requestedQuantities.get(itemId) ?? 0) + quantity
      );
    }

    const reservePayload: StockRequestItem[] = Array.from(
      requestedQuantities.entries()
    ).map(([itemId, quantity]) => ({ itemId, quantity }));

    // Atomically check availability, check stock, and decrement in one call
    let reservedItems: ReservedItemSnapshot[];
    try {
      reservedItems = await reserveCatalogStock(reservePayload);
    } catch (err) {
      if (
        err instanceof CatalogServiceError &&
        (err.status === 400 || err.status === 404 || err.status === 409)
      ) {
        return res.status(err.status).json({ message: err.message });
      }
      console.error("Catalog stock reserve error:", err);
      return res
        .status(503)
        .json({ message: "Catalog service is currently unavailable" });
    }

    if (reservedItems.length === 0) {
      return res
        .status(503)
        .json({ message: "Catalog service returned no reserved items" });
    }

    const sellerId = reservedItems[0].sellerId;
    let totalAmount = 0;
    const orderItems: IOrderItem[] = [];

    for (const snapshot of reservedItems) {
      // Single-seller rule per order (roll back if items span multiple sellers)
      if (snapshot.sellerId !== sellerId) {
        await releaseCatalogStock(reservePayload).catch((releaseErr) => {
          console.error(
            "Stock rollback failed after single-seller check:",
            releaseErr
          );
        });
        return res.status(400).json({
          message: "All items in a single order must belong to the same seller",
        });
      }

      const lineTotal = roundMoney(snapshot.unitPrice * snapshot.quantity);
      totalAmount += lineTotal;

      orderItems.push({
        itemId: snapshot.itemId,
        name: snapshot.name,
        foodType: snapshot.foodType,
        unit: snapshot.unit,
        servingSize: snapshot.servingSize,
        unitPrice: snapshot.unitPrice,
        quantity: snapshot.quantity,
        lineTotal,
      });
    }

    // Compensating rollback if saving the order to MongoDB fails
    const order = await Order.create({
      buyerId,
      sellerId,
      items: orderItems,
      totalAmount: roundMoney(totalAmount),
      status: OrderStatus.PENDING,
      deliveryAddress: deliveryAddress.trim(),
      notes: notes ? notes.trim() : "",
    }).catch(async (createErr) => {
      await releaseCatalogStock(reservePayload).catch((releaseErr) => {
        console.error(
          "Stock rollback failed after Order.create error:",
          releaseErr
        );
      });
      throw createErr;
    });

    return res.status(201).json({ order });
  } catch (err) {
    if (
      err instanceof mongoose.Error.ValidationError ||
      err instanceof mongoose.Error.CastError
    ) {
      return res.status(400).json({ message: err.message });
    }
    console.error("Create order error:", err);
    return res.status(500).json({ message: "Failed to create order" });
  }
});

// 2. List my orders (scoped to the caller's role)
router.get("/", async (req: Request, res: Response) => {
  try {
    const userId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    const filter: Record<string, unknown> = {};

    if (userRole === "BUYER") {
      filter.buyerId = userId;
    } else if (userRole === "SELLER") {
      filter.sellerId = userId;
    } else if (userRole === "RIDER") {
      filter.riderId = userId;
    } else {
      return res.status(403).json({ message: "Forbidden: Invalid user role" });
    }

    if (typeof req.query.status === "string" && req.query.status.trim()) {
      const normalized = req.query.status.trim().toUpperCase();
      if (!(Object.values(OrderStatus) as string[]).includes(normalized)) {
        return res.status(400).json({ message: "Invalid status filter" });
      }
      filter.status = normalized;
    }

    const orders = await Order.find(filter).sort({ createdAt: -1 });
    return res.json({ count: orders.length, orders });
  } catch (err) {
    console.error("List orders error:", err);
    return res.status(500).json({ message: "Failed to fetch orders" });
  }
});

// 3. Get a single order (only buyer, seller, or assigned rider)
router.get("/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }

    const userId = req.headers["x-user-id"] as string;
    const order = await Order.findById(id);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const isParticipant =
      order.buyerId === userId ||
      order.sellerId === userId ||
      order.riderId === userId;

    if (!isParticipant) {
      return res
        .status(403)
        .json({ message: "Forbidden: You do not have access to this order" });
    }

    return res.json({ order });
  } catch (err) {
    console.error("Get order error:", err);
    return res.status(500).json({ message: "Failed to fetch order" });
  }
});

// 4. Update order status (BUYER / SELLER; RIDER updates go through /api/deliveries)
router.patch("/:id/status", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }

    const userId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    if (userRole === "RIDER") {
      return res.status(403).json({
        message:
          "Forbidden: Riders must update delivery status through /api/deliveries/:id/status",
      });
    }

    if (userRole !== "BUYER" && userRole !== "SELLER") {
      return res.status(403).json({ message: "Forbidden: Invalid user role" });
    }

    const { status, pickupAddress } = req.body ?? {};
    if (
      typeof status !== "string" ||
      !(Object.values(OrderStatus) as string[]).includes(status)
    ) {
      return res.status(400).json({ message: "Invalid order status" });
    }
    const nextStatus = status as OrderStatus;

    const order = await Order.findById(id);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const isOwner =
      (userRole === "BUYER" && order.buyerId === userId) ||
      (userRole === "SELLER" && order.sellerId === userId);

    if (!isOwner) {
      return res
        .status(403)
        .json({ message: "Forbidden: You cannot update this order" });
    }

    const allowedNext = STATUS_TRANSITIONS[userRole][order.status] ?? [];
    if (!allowedNext.includes(nextStatus)) {
      return res.status(409).json({
        message: `Cannot change order from ${order.status} to ${nextStatus} as ${userRole}`,
      });
    }

    let cleanPickupAddress = "";
    if (nextStatus === OrderStatus.READY_FOR_PICKUP) {
      if (typeof pickupAddress !== "string" || !pickupAddress.trim()) {
        return res.status(400).json({
          message:
            "pickupAddress is required when marking an order READY_FOR_PICKUP",
        });
      }
      cleanPickupAddress = pickupAddress.trim();
    }

    // Matching the current status makes the update safe against simultaneous status changes
    const updated = await Order.findOneAndUpdate(
      { _id: id, status: order.status },
      { $set: { status: nextStatus } },
      { returnDocument: "after", runValidators: true }
    );

    if (!updated) {
      return res
        .status(409)
        .json({ message: "Order status changed concurrently; please retry" });
    }

    // Dispatch a delivery job in delivery-service when food is ready for pickup
    let delivery: Record<string, unknown> | null = null;
    if (nextStatus === OrderStatus.READY_FOR_PICKUP) {
      try {
        const itemCount = updated.items.reduce(
          (sum, item) => sum + item.quantity,
          0
        );
        delivery = await createDeliveryJob({
          orderId: updated._id.toString(),
          sellerId: updated.sellerId,
          pickupAddress: cleanPickupAddress,
          deliveryAddress: updated.deliveryAddress,
          notes: updated.notes,
          itemCount,
        });
      } catch (err) {
        console.error("Delivery service create error:", err);
        try {
          await Order.findOneAndUpdate(
            {
              _id: id,
              status: OrderStatus.READY_FOR_PICKUP,
              riderId: null,
            },
            { $set: { status: order.status } }
          );
        } catch (rollbackErr) {
          console.error("Order status rollback failed:", rollbackErr);
        }
        return res.status(503).json({
          message: "Delivery service is unavailable; order kept in PREPARING",
        });
      }
    }

    // Restore stock when a PENDING or CONFIRMED order is cancelled
    let stockRestored: boolean | undefined;
    if (nextStatus === OrderStatus.CANCELLED) {
      const releaseItems: StockRequestItem[] = updated.items.map((item) => ({
        itemId: item.itemId,
        quantity: item.quantity,
      }));
      try {
        await releaseCatalogStock(releaseItems);
        stockRestored = true;
      } catch (releaseErr) {
        console.error(
          `Stock release failed for cancelled order ${updated._id.toString()}:`,
          releaseErr
        );
        stockRestored = false;
      }
    }

    return res.json({
      order: updated,
      ...(delivery ? { delivery } : {}),
      ...(stockRestored !== undefined ? { stockRestored } : {}),
    });
  } catch (err) {
    console.error("Update order status error:", err);
    return res.status(500).json({ message: "Failed to update order status" });
  }
});

export default router;