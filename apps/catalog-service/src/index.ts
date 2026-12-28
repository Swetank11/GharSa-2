import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import itemRoutes from "./routes/item.routes.js";
import internalRoutes from "./routes/internal.route.js"; // ← 1. import (keep .js)

const app = express();
const PORT = process.env.PORT || 4002;
const MONGO_URI = process.env.MONGO_URI;

app.use(express.json());
app.use("/internal", internalRoutes);

app.get("/health", (_req, res) => {
  res.json({ service: "catalog-service", status: "ok" });
});

app.use("/api/catalog/items", itemRoutes); // ← 2. mount prefix

const start = async () => {
  if (!MONGO_URI) {
    throw new Error("MONGO_URI is not set in .env");
  }

  await mongoose.connect(MONGO_URI);
  console.log("Catalog Service connected to MongoDB");

  app.listen(PORT, () => {
    console.log(`Catalog Service running on port ${PORT}`);
  });
};

start().catch((err) => {
  console.error("Failed to start Catalog Service:", err);
  process.exit(1);
});