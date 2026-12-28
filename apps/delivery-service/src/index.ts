import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import deliveryRoutes from "./routes/delivery.route.js";
import internalRoutes from "./routes/internal.route.js";
import { connectRabbitMQ } from "./lib/rabbitmq.js";

const app = express();
const PORT = process.env.PORT || 4004;
const MONGO_URI = process.env.MONGO_URI;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ service: "delivery-service", status: "ok" });
});

app.use("/api/deliveries", deliveryRoutes);
app.use("/internal", internalRoutes); // NOT proxied by api-gateway

const start = async () => {
  if (!MONGO_URI) {
    throw new Error("MONGO_URI is not set in .env");
  }

  await mongoose.connect(MONGO_URI);
  console.log("Delivery Service connected to MongoDB");
  await connectRabbitMQ("delivery-service");

  app.listen(PORT, () => {
    console.log(`Delivery Service running on port ${PORT}`);
  });
};

start().catch((err) => {
  console.error("Failed to start Delivery Service:", err);
  process.exit(1);
});