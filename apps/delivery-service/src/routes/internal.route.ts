import { timingSafeEqual } from "node:crypto";
import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Delivery, DeliveryStatus } from "../models/delivery.js";


const router = Router();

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

const isDuplicateKeyError = (err: unknown): boolean =>
  typeof err === "object" &&
  err !== null &&
  "code" in err &&
  (err as { code?: unknown }).code === 11000;

router.use(requireInternalKey);

// 1. Create a delivery job when an order hits READY_FOR_PICKUP (idempotent)
router.post("/deliveries", async (req: Request, res: Response) => {
  const { orderId, sellerId, pickupAddress, deliveryAddress, notes, itemCount } =
    req.body ?? {};

  if (typeof orderId !== "string" || !mongoose.isObjectIdOrHexString(orderId)) {
    return res.status(400).json({ message: "Valid orderId is required" });
  }

  if (typeof sellerId !== "string" || !sellerId.trim()) {
    return res.status(400).json({ message: "sellerId is required" });
  }

  if (typeof pickupAddress !== "string" || !pickupAddress.trim()) {
    return res.status(400).json({ message: "pickupAddress is required" });
  }

  if (typeof deliveryAddress !== "string" || !deliveryAddress.trim()) {
    return res.status(400).json({ message: "deliveryAddress is required" });
  }

  if (notes !== undefined && typeof notes !== "string") {
    return res.status(400).json({ message: "notes must be a string" });
  }

  if (
    typeof itemCount !== "number" ||
    !Number.isInteger(itemCount) ||
    itemCount < 1
  ) {
    return res
      .status(400)
      .json({ message: "itemCount must be a whole number >= 1" });
  }

  try {
    const existing = await Delivery.findOne({ orderId });
    if (existing) {
      return res.json({ delivery: existing, created: false });
    }

    const delivery = await Delivery.create({
      orderId,
      sellerId: sellerId.trim(),
      pickupAddress: pickupAddress.trim(),
      deliveryAddress: deliveryAddress.trim(),
      notes: notes ? notes.trim() : "",
      itemCount,
    });

    return res.status(201).json({ delivery, created: true });
  } catch (err) {
    // Handle concurrent retries hitting the unique orderId index
    if (isDuplicateKeyError(err)) {
      const existing = await Delivery.findOne({ orderId });
      if (existing) {
        return res.json({ delivery: existing, created: false });
      }
    }

    if (
      err instanceof mongoose.Error.ValidationError ||
      err instanceof mongoose.Error.CastError
    ) {
      return res.status(400).json({ message: err.message });
    }

    console.error("Create delivery error:", err);
    return res.status(500).json({ message: "Failed to create delivery" });
  }
});

// 2. Cancel a delivery before pickup (called if an order is cancelled)
router.patch(
  "/deliveries/order/:orderId/cancel",
  async (req: Request, res: Response) => {
    const { orderId } = req.params;
    if (!mongoose.isObjectIdOrHexString(orderId)) {
      return res.status(400).json({ message: "Invalid orderId" });
    }

    try {
      const delivery = await Delivery.findOneAndUpdate(
        {
          orderId,
          status: { $in: [DeliveryStatus.UNASSIGNED, DeliveryStatus.ASSIGNED] },
        },
        { $set: { status: DeliveryStatus.CANCELLED } },
        { returnDocument: "after" }
      );

      if (!delivery) {
        const existing = await Delivery.findOne({ orderId });
        if (!existing) {
          return res
            .status(404)
            .json({ message: "Delivery not found for this order" });
        }
        if (existing.status === DeliveryStatus.CANCELLED) {
          return res.json({ delivery: existing, cancelled: false });
        }
        return res.status(409).json({
          message: `Cannot cancel delivery from status ${existing.status}`,
        });
      }

      return res.json({ delivery, cancelled: true });
    } catch (err) {
      console.error("Cancel delivery error:", err);
      return res.status(500).json({ message: "Failed to cancel delivery" });
    }
  }
);

export default router;