import "dotenv/config";
import { Bot } from "grammy";
import mongoose from "mongoose";
import { TelegramLink } from "./models/TelegramLink.js";

import http from "http";

const PORT = Number(process.env.PORT) || 4005;
http
  .createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Bot Service is running");
  })
  .listen(PORT, "0.0.0.0", () => {
    console.log(`Health check server listening on port ${PORT}`);
  });

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const MONGO_URI = process.env.MONGO_URI;
const CATALOG_SERVICE_URL = process.env.CATALOG_SERVICE_URL || "http://localhost:4002";
const INTERNAL_SERVICE_KEY = process.env.INTERNAL_SERVICE_KEY;

if (!BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not set in .env");
if (!MONGO_URI) throw new Error("MONGO_URI is not set in .env");
if (!INTERNAL_SERVICE_KEY) throw new Error("INTERNAL_SERVICE_KEY is not set in .env");

const bot = new Bot(BOT_TOKEN);

const USAGE = [
  "GharSa Seller Bot",
  "",
  "1) Link your seller account:",
  "/link <your_seller_id>",
  "",
  "2) Add an item (minimum 3 fields):",
  "/add Name | Price | Stock",
  "",
  "Full format (optional fields have defaults):",
  "/add Name | Price | Stock | Category | VEG/NON_VEG | Unit | Qty | Description",
  "",
  "Units: PLATE, BOWL, PIECE, PACK, KG, GRAM, LITRE, ML",
  "",
  "Example:",
  "/add Veg Momos | 80 | 15 | snacks | VEG | PLATE | 6 | Steamed with spicy chutney",
].join("\n");

bot.command("start", (ctx) => ctx.reply(USAGE));
bot.command("help", (ctx) => ctx.reply(USAGE));

bot.command("myid", (ctx) => {
  const tgId = ctx.from?.id;
  return ctx.reply(`Your Telegram ID: ${tgId}`);
});

bot.command("link", async (ctx) => {
  const sellerId = ctx.match.trim();
  const telegramUserId = String(ctx.from?.id ?? "");

  if (!telegramUserId) {
    return ctx.reply("Could not read your Telegram user ID.");
  }
  if (!sellerId || !mongoose.isObjectIdOrHexString(sellerId)) {
    return ctx.reply("Usage: /link <valid_seller_object_id>");
  }

  await TelegramLink.findOneAndUpdate(
    { telegramUserId },
    { $set: { sellerId } },
    { upsert: true, returnDocument: "after" }
  );

  return ctx.reply(`Linked your Telegram account to sellerId: ${sellerId}`);
});

bot.command("add", async (ctx) => {
  const telegramUserId = String(ctx.from?.id ?? "");
  const link = await TelegramLink.findOne({ telegramUserId });

  if (!link) {
    return ctx.reply(
      "Your Telegram account is not linked yet.\nUse: /link <your_seller_id>"
    );
  }

  const parts = ctx.match
    .split("|")
    .map((p) => p.trim());

  if (parts.length < 3 || !parts[0]) {
    return ctx.reply(
      "Please provide at least Name | Price | Stock.\nExample: /add Momos | 80 | 10"
    );
  }

  const [name, priceRaw, stockRaw, categoryRaw, foodTypeRaw, unitRaw, qtyRaw, descriptionRaw] = parts;
  const price = Number(priceRaw);
  const stock = Number(stockRaw);
  const quantity = qtyRaw ? Number(qtyRaw) : 1;

  if (!Number.isFinite(price) || price < 0) {
    return ctx.reply("Price must be a valid number >= 0.");
  }
  if (!Number.isInteger(stock) || stock < 0) {
    return ctx.reply("Stock must be a whole number >= 0.");
  }
  if (!Number.isFinite(quantity) || quantity < 0.01) {
    return ctx.reply("Quantity must be a valid number >= 0.01.");
  }

  const payload = {
    sellerId: link.sellerId,
    name,
    price,
    stock,
    category: categoryRaw || "snacks",
    foodType: (foodTypeRaw || "VEG").toUpperCase(),
    unit: (unitRaw || "PLATE").toUpperCase(),
    quantity,
    description: descriptionRaw || "",
  };

  try {
    const res = await fetch(`${CATALOG_SERVICE_URL}/internal/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-key": INTERNAL_SERVICE_KEY,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      item?: { _id: string; name: string; price: number; stock: number; category: string; foodType: string; unit: string; quantity: number };
      message?: string;
    };

    if (!res.ok || !data.item) {
      return ctx.reply(`Failed to add item: ${data.message || res.statusText}`);
    }

    const i = data.item;
    return ctx.reply(
      `Added to GharSa Catalog:\n` +
        `• ${i.name} (${i.foodType})\n` +
        `• ₹${i.price} per ${i.quantity} ${i.unit}\n` +
        `• Stock: ${i.stock} | Category: ${i.category}\n` +
        `• ID: ${i._id}`
    );
  } catch (err) {
    console.error("Add item via bot error:", err);
    return ctx.reply("Catalog service is unreachable right now. Please try again.");
  }
});

const start = async () => {
  await mongoose.connect(MONGO_URI);
  console.log("Bot Service connected to MongoDB");
  console.log("Starting Telegram bot (long polling)...");
  await bot.start();
};

start().catch((err) => {
  console.error("Failed to start Bot Service:", err);
  process.exit(1);
});