import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Delivery, DeliveryStatus } from "../models/Delivery.js";

const router = Router();

type SyncableOrderStatus = "OUT_FOR_DELIVERY" | "DELIVERED";

interface OrderSyncPayload {
  riderId?: string;
  status?: SyncableOrderStatus;
}

// Allowed delivery status changes for the assigned rider
const RIDER_TRANSITIONS: Partial<Record<DeliveryStatus, DeliveryStatus[]>> = {
  [DeliveryStatus.ASSIGNED]: [DeliveryStatus.PICKED_UP],
  [DeliveryStatus.PICKED_UP]: [DeliveryStatus.DELIVERED],
};

// Maps delivery states to the parent order states in order-service
const DELIVERY_TO_ORDER_STATUS: Partial<
  Record<DeliveryStatus, SyncableOrderStatus>
> = {
  [DeliveryStatus.PICKED_UP]: "OUT_FOR_DELIVERY",
  [DeliveryStatus.DELIVERED]: "DELIVERED",
};

const syncOrderDelivery = async (
  orderId: string,
  payload: OrderSyncPayload
): Promise<void> => {
  const baseUrl = process.env.ORDER_SERVICE_URL || "http://localhost:4003";
  const internalKey = process.env.INTERNAL_SERVICE_KEY;
  if (!internalKey) {
    throw new Error("INTERNAL_SERVICE_KEY is not configured");
  }

  const res = await fetch(
    `${baseUrl}/internal/orders/${orderId}/delivery-sync`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "x-internal-key": internalKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    }
  );

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new Error(
      `Order service sync failed (${res.status}): ${errorText || "unknown error"}`
    );
  }
};

// Every delivery route requires verified identity headers from api-gateway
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

const requireRider = (req: Request, res: Response, next: NextFunction) => {
  if (req.headers["x-user-role"] !== "RIDER") {
    res
      .status(403)
      .json({ message: "Forbidden: Only riders can perform this action" });
    return;
  }

  next();
};

router.use(requireUser);

// 1. Browse unassigned deliveries ready for pickup (RIDER only, FIFO)
// Must stay ABOVE router.get("/:id", ...)
router.get("/available", requireRider, async (_req: Request, res: Response) => {
  try {
    const deliveries = await Delivery.find({
      status: DeliveryStatus.UNASSIGNED,
      riderId: null,
    }).sort({ createdAt: 1 });

    return res.json({ count: deliveries.length, deliveries });
  } catch (err) {
    console.error("List available deliveries error:", err);
    return res
      .status(500)
      .json({ message: "Failed to fetch available deliveries" });
  }
});

// 2. List my deliveries (RIDER sees assigned jobs; SELLER sees their pickups)
router.get("/", async (req: Request, res: Response) => {
  try {
    const userId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    const filter: Record<string, unknown> = {};
    if (userRole === "RIDER") {
      filter.riderId = userId;
    } else if (userRole === "SELLER") {
      filter.sellerId = userId;
    } else {
      return res.status(403).json({
        message: "Forbidden: Track your orders through /api/orders",
      });
    }

    if (typeof req.query.status === "string" && req.query.status.trim()) {
      const normalized = req.query.status.trim().toUpperCase();
      if (!(Object.values(DeliveryStatus) as string[]).includes(normalized)) {
        return res.status(400).json({ message: "Invalid status filter" });
      }
      filter.status = normalized;
    }

    const deliveries = await Delivery.find(filter).sort({ createdAt: -1 });
    return res.json({ count: deliveries.length, deliveries });
  } catch (err) {
    console.error("List deliveries error:", err);
    return res.status(500).json({ message: "Failed to fetch deliveries" });
  }
});

// 3. Get a single delivery (assigned rider or seller only)
router.get("/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid delivery ID" });
    }

    const userId = req.headers["x-user-id"] as string;
    const delivery = await Delivery.findById(id);
    if (!delivery) {
      return res.status(404).json({ message: "Delivery not found" });
    }

    if (delivery.riderId !== userId && delivery.sellerId !== userId) {
      return res
        .status(403)
        .json({ message: "Forbidden: You do not have access to this delivery" });
    }

    return res.json({ delivery });
  } catch (err) {
    console.error("Get delivery error:", err);
    return res.status(500).json({ message: "Failed to fetch delivery" });
  }
});

// 4. Atomically claim an available delivery (RIDER only)
router.patch("/:id/claim", requireRider, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid delivery ID" });
    }

    const userId = req.headers["x-user-id"] as string;

    const delivery = await Delivery.findOneAndUpdate(
      {
        _id: id,
        status: DeliveryStatus.UNASSIGNED,
        riderId: null,
      },
      {
        $set: {
          riderId: userId,
          status: DeliveryStatus.ASSIGNED,
          assignedAt: new Date(),
        },
      },
      { returnDocument: "after", runValidators: true }
    );

    if (!delivery) {
      const existing = await Delivery.findById(id).select("status riderId");
      if (!existing) {
        return res.status(404).json({ message: "Delivery not found" });
      }
      if (existing.status !== DeliveryStatus.UNASSIGNED) {
        return res.status(409).json({
          message: `Delivery cannot be claimed from status ${existing.status}`,
        });
      }
      if (existing.riderId !== null) {
        return res
          .status(409)
          .json({ message: "Delivery has already been claimed by another rider" });
      }
      return res
        .status(409)
        .json({ message: "Delivery was updated concurrently; please retry" });
    }

    // Sync riderId back to order-service; roll back if order-service rejects/fails
    try {
      await syncOrderDelivery(delivery.orderId, { riderId: userId });
    } catch (syncErr) {
      console.error("Order sync error on claim:", syncErr);
      try {
        await Delivery.findOneAndUpdate(
          { _id: id, riderId: userId, status: DeliveryStatus.ASSIGNED },
          {
            $set: {
              riderId: null,
              status: DeliveryStatus.UNASSIGNED,
              assignedAt: null,
            },
          }
        );
      } catch (rollbackErr) {
        console.error("Claim rollback failed:", rollbackErr);
      }
      return res
        .status(503)
        .json({ message: "Could not sync claim with order service; please retry" });
    }

    return res.json({ delivery });
  } catch (err) {
    console.error("Claim delivery error:", err);
    return res.status(500).json({ message: "Failed to claim delivery" });
  }
});

// 5. Update delivery status: ASSIGNED -> PICKED_UP -> DELIVERED (assigned RIDER)
router.patch("/:id/status", requireRider, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid delivery ID" });
    }

    const userId = req.headers["x-user-id"] as string;
    const { status } = req.body ?? {};

    if (
      typeof status !== "string" ||
      !(Object.values(DeliveryStatus) as string[]).includes(status)
    ) {
      return res.status(400).json({ message: "Invalid delivery status" });
    }
    const nextStatus = status as DeliveryStatus;

    const delivery = await Delivery.findById(id);
    if (!delivery) {
      return res.status(404).json({ message: "Delivery not found" });
    }

    if (delivery.riderId !== userId) {
      return res
        .status(403)
        .json({ message: "Forbidden: You are not assigned to this delivery" });
    }

    const allowedNext = RIDER_TRANSITIONS[delivery.status] ?? [];
    const mappedOrderStatus = DELIVERY_TO_ORDER_STATUS[nextStatus];
    if (!allowedNext.includes(nextStatus) || !mappedOrderStatus) {
      return res.status(409).json({
        message: `Cannot change delivery from ${delivery.status} to ${nextStatus}`,
      });
    }

    const timestampField =
      nextStatus === DeliveryStatus.PICKED_UP ? "pickedUpAt" : "deliveredAt";

    const updated = await Delivery.findOneAndUpdate(
      { _id: id, riderId: userId, status: delivery.status },
      { $set: { status: nextStatus, [timestampField]: new Date() } },
      { returnDocument: "after", runValidators: true }
    );

    if (!updated) {
      return res
        .status(409)
        .json({ message: "Delivery status changed concurrently; please retry" });
    }

    // Sync parent order status; roll back if order-service rejects/fails
    try {
      await syncOrderDelivery(updated.orderId, {
        riderId: userId,
        status: mappedOrderStatus,
      });
    } catch (syncErr) {
      console.error("Order sync error on status update:", syncErr);
      try {
        await Delivery.findOneAndUpdate(
          { _id: id, riderId: userId, status: nextStatus },
          { $set: { status: delivery.status, [timestampField]: null } }
        );
      } catch (rollbackErr) {
        console.error("Status rollback failed:", rollbackErr);
      }
      return res.status(503).json({
        message: "Could not sync status with order service; please retry",
      });
    }

    return res.json({ delivery: updated });
  } catch (err) {
    console.error("Update delivery status error:", err);
    return res.status(500).json({ message: "Failed to update delivery status" });
  }
});

// 6. Ping live rider coordinates (assigned RIDER, active delivery only)
router.patch(
  "/:id/location",
  requireRider,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      if (!mongoose.isObjectIdOrHexString(id)) {
        return res.status(400).json({ message: "Invalid delivery ID" });
      }

      const { lng, lat } = req.body ?? {};
      if (
        typeof lng !== "number" ||
        !Number.isFinite(lng) ||
        lng < -180 ||
        lng > 180 ||
        typeof lat !== "number" ||
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90
      ) {
        return res.status(400).json({
          message:
            "Valid numeric lng (-180..180) and lat (-90..90) are required",
        });
      }

      const userId = req.headers["x-user-id"] as string;
      const updated = await Delivery.findOneAndUpdate(
        {
          _id: id,
          riderId: userId,
          status: { $in: [DeliveryStatus.ASSIGNED, DeliveryStatus.PICKED_UP] },
        },
        {
          $set: {
            currentLocation: {
              type: "Point",
              coordinates: [lng, lat],
              updatedAt: new Date(),
            },
          },
        },
        { returnDocument: "after", runValidators: true }
      );

      if (!updated) {
        const existing = await Delivery.findById(id).select("riderId status");
        if (!existing) {
          return res.status(404).json({ message: "Delivery not found" });
        }
        if (existing.riderId !== userId) {
          return res
            .status(403)
            .json({ message: "Forbidden: You are not assigned to this delivery" });
        }
        return res.status(409).json({
          message: `Cannot update location while delivery is ${existing.status}`,
        });
      }

      return res.json({
        deliveryId: updated._id,
        orderId: updated.orderId,
        currentLocation: updated.currentLocation,
      });
    } catch (err) {
      console.error("Update location error:", err);
      return res.status(500).json({ message: "Failed to update location" });
    }
  }
);

export default router;