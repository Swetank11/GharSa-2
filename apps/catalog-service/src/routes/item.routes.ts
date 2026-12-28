import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Item, FoodType } from "../models/item.js";

const router = Router();

// Fields a seller is allowed to set or update (never sellerId or _id)
const ALLOWED_ITEM_FIELDS = [
  "name",
  "description",
  "price",
  "category",
  "foodType",
  "unit",
  "quantity",
  "stock",
  "isAvailable",
  "imageUrl",
] as const;

// Guard middleware for Seller-only endpoints
const requireSeller = (req: Request, res: Response, next: NextFunction) => {
  const userId = req.headers["x-user-id"];
  const userRole = req.headers["x-user-role"];

  if (!userId || typeof userId !== "string") {
    res.status(401).json({ message: "Unauthorized: Missing user context" });
    return;
  }

  if (userRole !== "SELLER") {
    res.status(403).json({ message: "Forbidden: Only sellers can manage items" });
    return;
  }

  next();
};

// 1. Browse & filter items (PUBLIC)
router.get("/", async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};

    if (typeof req.query.category === "string" && req.query.category.trim()) {
      filter.category = req.query.category.trim().toLowerCase();
    }

    if (typeof req.query.foodType === "string" && req.query.foodType.trim()) {
      const normalized = req.query.foodType.trim().toUpperCase();
      if (!(Object.values(FoodType) as string[]).includes(normalized)) {
        return res.status(400).json({ message: "Invalid foodType filter" });
      }
      filter.foodType = normalized;
    }

    if (req.query.available === "true") filter.isAvailable = true;
    if (req.query.available === "false") filter.isAvailable = false;

    if (typeof req.query.sellerId === "string" && req.query.sellerId.trim()) {
      filter.sellerId = req.query.sellerId.trim();
    }

    const items = await Item.find(filter).sort({ createdAt: -1 });
    return res.json({ count: items.length, items });
  } catch (err) {
    console.error("List items error:", err);
    return res.status(500).json({ message: "Failed to fetch items" });
  }
});

// 2. Get a single item by ID (PUBLIC)
router.get("/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }

    const item = await Item.findById(id);
    if (!item) return res.status(404).json({ message: "Item not found" });

    return res.json({ item });
  } catch (err) {
    console.error("Get item error:", err);
    return res.status(500).json({ message: "Failed to fetch item" });
  }
});

// 3. Create a new item (SELLER only)
router.post("/", requireSeller, async (req: Request, res: Response) => {
  try {
    const sellerId = req.headers["x-user-id"] as string;
    const body = req.body ?? {};

    const payload: Record<string, unknown> = { sellerId };
    for (const field of ALLOWED_ITEM_FIELDS) {
      if (body[field] !== undefined) {
        payload[field] = body[field];
      }
    }

    const item = await Item.create(payload);
    return res.status(201).json({ item });
  } catch (err) {
    if (
      err instanceof mongoose.Error.ValidationError ||
      err instanceof mongoose.Error.CastError
    ) {
      return res.status(400).json({ message: err.message });
    }
    console.error("Create item error:", err);
    return res.status(500).json({ message: "Failed to create item" });
  }
});

// 4. Update own item (SELLER only)
router.patch("/:id", requireSeller, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }

    const sellerId = req.headers["x-user-id"] as string;
    const body = req.body ?? {};

    const updates: Record<string, unknown> = {};
    for (const field of ALLOWED_ITEM_FIELDS) {
      if (body[field] !== undefined) {
        updates[field] = body[field];
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "No valid fields provided to update" });
    }

    const item = await Item.findOneAndUpdate(
      { _id: id, sellerId },
      { $set: updates },
      { returnDocument: "after", runValidators: true }
    );

    if (!item) {
      return res.status(404).json({ message: "Item not found or not owned by you" });
    }

    return res.json({ item });
  } catch (err) {
    if (
      err instanceof mongoose.Error.ValidationError ||
      err instanceof mongoose.Error.CastError
    ) {
      return res.status(400).json({ message: err.message });
    }
    console.error("Update item error:", err);
    return res.status(500).json({ message: "Failed to update item" });
  }
});

// 5. Delete own item (SELLER only)
router.delete("/:id", requireSeller, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }

    const sellerId = req.headers["x-user-id"] as string;
    const deleted = await Item.findOneAndDelete({ _id: id, sellerId });

    if (!deleted) {
      return res.status(404).json({ message: "Item not found or not owned by you" });
    }

    return res.json({ message: "Item deleted", id: deleted._id });
  } catch (err) {
    console.error("Delete item error:", err);
    return res.status(500).json({ message: "Failed to delete item" });
  }
});

export default router;