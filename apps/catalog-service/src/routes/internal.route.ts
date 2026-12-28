import { timingSafeEqual } from "node:crypto";
import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Item } from "../models/item.js";
import {FoodType, ItemUnit } from "../models/item.js";

const router = Router();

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

router.post("/stock/reserve", async (req: Request, res: Response) => {
  const { items } = req.body ?? {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: "items must be a non-empty array" });
  }

  const reserved: Array<{
    itemId: string;
    sellerId: string;
    name: string;
    foodType: string;
    unit: string;
    servingSize: number;
    unitPrice: number;
    quantity: number;
    remainingStock: number;
  }> = [];

  try {
    for (const entry of items) {
      const { itemId, quantity } = entry as { itemId?: string; quantity?: number };

      if (!itemId || !mongoose.isObjectIdOrHexString(itemId)) {
        throw { status: 400, message: `Invalid itemId: ${String(itemId)}` };
      }
      if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) {
        throw { status: 400, message: "quantity must be a whole number >= 1" };
      }

      const updated = await Item.findOneAndUpdate(
        { _id: itemId, isAvailable: true, stock: { $gte: quantity } },
        { $inc: { stock: -quantity } },
        { returnDocument: "after" }
      );

      if (!updated) {
        const exists = await Item.findById(itemId).select("isAvailable stock name");
        if (!exists) throw { status: 404, message: `Item not found: ${itemId}` };
        if (!exists.isAvailable) throw { status: 409, message: `${exists.name} is unavailable` };
        throw { status: 409, message: `Insufficient stock for ${exists.name}` };
      }

      reserved.push({
        itemId: updated._id.toString(),
        sellerId: updated.sellerId,
        name: updated.name,
        foodType: updated.foodType,
        unit: updated.unit,
        servingSize: updated.quantity,
        unitPrice: updated.price,
        quantity,
        remainingStock: updated.stock,
      });
    }

    return res.json({ items: reserved });
  } catch (err: unknown) {
    // Roll back any stock already decremented in this batch
    for (const r of reserved) {
      await Item.findByIdAndUpdate(r.itemId, { $inc: { stock: r.quantity } }).catch(() => {});
    }

    const custom = err as { status?: number; message?: string };
    if (custom?.status) {
      return res.status(custom.status).json({ message: custom.message });
    }
    console.error("Reserve stock error:", err);
    return res.status(500).json({ message: "Failed to reserve stock" });
  }
});

router.post("/stock/release", async (req: Request, res: Response) => {
  const { items } = req.body ?? {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: "items must be a non-empty array" });
  }

  try {
    for (const entry of items) {
      const { itemId, quantity } = entry as { itemId?: string; quantity?: number };
      if (!itemId || !mongoose.isObjectIdOrHexString(itemId) || typeof quantity !== "number" || quantity < 1) {
        continue;
      }
      await Item.findByIdAndUpdate(itemId, { $inc: { stock: quantity } });
    }
    return res.json({ released: true });
  } catch (err) {
    console.error("Release stock error:", err);
    return res.status(500).json({ message: "Failed to release stock" });
  }
});
// Create a catalog item from an internal service (e.g. Telegram bot-service)
router.post("/items", async (req: Request, res: Response) => {
  const {
    sellerId,
    name,
    description,
    price,
    category,
    foodType,
    unit,
    quantity,
    stock,
    isAvailable,
    imageUrl,
  } = req.body ?? {};

  if (typeof sellerId !== "string" || !sellerId.trim()) {
    return res.status(400).json({ message: "sellerId is required" });
  }
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ message: "name is required" });
  }
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
    return res.status(400).json({ message: "price must be a number >= 0" });
  }
  if (typeof category !== "string" || !category.trim()) {
    return res.status(400).json({ message: "category is required" });
  }

  const normalizedFoodType = String(foodType ?? "VEG").toUpperCase();
  if (!(Object.values(FoodType) as string[]).includes(normalizedFoodType)) {
    return res.status(400).json({
      message: `foodType must be one of: ${Object.values(FoodType).join(", ")}`,
    });
  }

  const normalizedUnit = String(unit ?? "PLATE").toUpperCase();
  if (!(Object.values(ItemUnit) as string[]).includes(normalizedUnit)) {
    return res.status(400).json({
      message: `unit must be one of: ${Object.values(ItemUnit).join(", ")}`,
    });
  }

  const servingQty = quantity ?? 1;
  if (typeof servingQty !== "number" || !Number.isFinite(servingQty) || servingQty < 0.01) {
    return res.status(400).json({ message: "quantity must be a number >= 0.01" });
  }

  const itemStock = stock ?? 1;
  if (typeof itemStock !== "number" || !Number.isInteger(itemStock) || itemStock < 0) {
    return res.status(400).json({ message: "stock must be a whole number >= 0" });
  }

  try {
    const item = await Item.create({
      sellerId: sellerId.trim(),
      name: name.trim(),
      description: typeof description === "string" ? description.trim() : "",
      price,
      category: category.trim().toLowerCase(),
      foodType: normalizedFoodType as FoodType,
      unit: normalizedUnit as ItemUnit,
      quantity: servingQty,
      stock: itemStock,
      isAvailable: typeof isAvailable === "boolean" ? isAvailable : true,
      imageUrl: typeof imageUrl === "string" ? imageUrl.trim() : "",
    });

    return res.status(201).json({ item });
  } catch (err) {
    if (err instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({ message: err.message });
    }
    console.error("Internal create item error:", err);
    return res.status(500).json({ message: "Failed to create item" });
  }
});


export default router;