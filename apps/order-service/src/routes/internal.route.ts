import { timingSafeEqual } from "node:crypto";
import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Order, OrderStatus } from "../models/order.js";
import { publishEvent } from "../lib/rabbitmq.js";

const router = Router();

type SyncableOrderStatus =
  | OrderStatus.OUT_FOR_DELIVERY
  | OrderStatus.DELIVERED;

const SYNCABLE_STATUSES = new Set<string>([
  OrderStatus.OUT_FOR_DELIVERY,
  OrderStatus.DELIVERED,
]);

const PREVIOUS_REQUIRED_STATUS: Record<SyncableOrderStatus, OrderStatus> = {
  [OrderStatus.OUT_FOR_DELIVERY]: OrderStatus.READY_FOR_PICKUP,
  [OrderStatus.DELIVERED]: OrderStatus.OUT_FOR_DELIVERY,
};

// Constant-time check for the shared x-internal-key header
const requireInternalKey = (req: Request, res: Response, next: NextFunction) => {
  const expectedKey = process.env.INTERNAL_SERVICE_KEY;
  if (!expectedKey) {
    res.status(500).json({ message: "INTERNAL_SERVICE_KEY is not configured" });
    return;
  }

  const providedKey = req.headers["x-internal-key"];
  if (typeof providedKey !== "string") {
    res.status(401).json({ message: "Unauthorized: Missing internal key" });
    return;
  }

  const expectedBuf = Buffer.from(expectedKey, "utf8");
  const providedBuf = Buffer.from(providedKey, "utf8");

  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    res.status(401).json({ message: "Unauthorized: Invalid internal key" });
    return;
  }

  next();
};

router.use(requireInternalKey);

// Sync rider assignment and delivery status changes coming from delivery-service
router.patch(
  "/orders/:id/delivery-sync",
  async (req: Request, res: Response) => {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }

    const { riderId, status } = req.body ?? {};

    if (typeof riderId !== "string" || !riderId.trim()) {
      return res.status(400).json({ message: "riderId is required" });
    }
    const cleanRiderId = riderId.trim();

    if (status !== undefined) {
      if (typeof status !== "string" || !SYNCABLE_STATUSES.has(status)) {
        return res.status(400).json({
          message: "status must be OUT_FOR_DELIVERY or DELIVERED when provided",
        });
      }
    }

    try {
      // Case A: Claim sync only ({ riderId })
      if (status === undefined) {
        const updated = await Order.findOneAndUpdate(
          {
            _id: id,
            status: OrderStatus.READY_FOR_PICKUP,
            $or: [{ riderId: null }, { riderId: cleanRiderId }],
          },
          { $set: { riderId: cleanRiderId } },
          { returnDocument: "after", runValidators: true }
        );

        if (!updated) {
          const existing = await Order.findById(id).select("status riderId");
          if (!existing) {
            return res.status(404).json({ message: "Order not found" });
          }
          if (existing.status !== OrderStatus.READY_FOR_PICKUP) {
            return res.status(409).json({
              message: `Cannot assign rider while order is ${existing.status}`,
            });
          }
          if (existing.riderId !== null && existing.riderId !== cleanRiderId) {
            return res
              .status(409)
              .json({ message: "Order is already assigned to another rider" });
          }
          return res
            .status(409)
            .json({ message: "Order changed concurrently; please retry" });
        }

        void publishEvent("order.rider_assigned", {
          orderId: updated._id.toString(),
          buyerId: updated.buyerId,
          sellerId: updated.sellerId,
          riderId: updated.riderId,
          status: updated.status,
        });

        return res.json({ order: updated });
      }

      // Case B: Status sync ({ riderId, status: "OUT_FOR_DELIVERY" | "DELIVERED" })
      const nextStatus = status as SyncableOrderStatus;
      const requiredPrev = PREVIOUS_REQUIRED_STATUS[nextStatus];

      const updated = await Order.findOneAndUpdate(
        {
          _id: id,
          riderId: cleanRiderId,
          status: requiredPrev,
        },
        { $set: { status: nextStatus } },
        { returnDocument: "after", runValidators: true }
      );

      if (!updated) {
        const existing = await Order.findById(id);
        if (!existing) {
          return res.status(404).json({ message: "Order not found" });
        }
        if (existing.riderId !== cleanRiderId) {
          return res
            .status(409)
            .json({ message: "Order is not assigned to this rider" });
        }
        // Idempotent retry if the order already moved to this status
        if (existing.status === nextStatus) {
          return res.json({ order: existing });
        }
        return res.status(409).json({
          message: `Cannot sync order from ${existing.status} to ${nextStatus}`,
        });
      }

      void publishEvent("order.status_updated", {
        orderId: updated._id.toString(),
        buyerId: updated.buyerId,
        sellerId: updated.sellerId,
        riderId: updated.riderId,
        previousStatus: requiredPrev,
        status: nextStatus,
      });

      return res.json({ order: updated });
    } catch (err) {
      console.error("Order delivery-sync error:", err);
      return res.status(500).json({ message: "Failed to sync delivery update" });
    }
  }
);

export default router;