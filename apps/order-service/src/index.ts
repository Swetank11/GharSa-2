import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import orderRoutes from "./routes/order.route.js"; // match exact filename (order.route.ts vs order.routes.ts)
import internalRoutes from "./routes/internal.route.js"; // ← required for delivery-service sync
import { connectRabbitMQ } from "./lib/rabbitmq.js";

const app = express();
const PORT = process.env.PORT || 4003;
const MONGO_URI = process.env.MONGO_URI;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ service: "order-service", status: "ok" });
});

app.use("/api/orders", orderRoutes);
app.use("/internal", internalRoutes); // ← NOT proxied by api-gateway

const start = async () => {
  if (!MONGO_URI) {
    throw new Error("MONGO_URI is not set in .env");
  }

  await mongoose.connect(MONGO_URI);
  console.log("Order Service connected to MongoDB");
  await connectRabbitMQ("order-service");

  app.listen(PORT, () => {
    console.log(`Order Service running on port ${PORT}`);
  });
};

start().catch((err) => {
  console.error("Failed to start Order Service:", err);
  process.exit(1);
});