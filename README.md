# GharSa

**GharSa** is a microservices-based hyperlocal food ordering, real-time delivery tracking, and Telegram-powered catalog management platform. Built with **Next.js**, **Node.js/TypeScript**, **Express**, **MongoDB**, and **grammy**, it separates core business domains into independent services with isolated databases and authenticated inter-service communication.

---

## Table of Contents

1. [Overview & Key Features](#overview--key-features)
2. [System Architecture](#system-architecture)
3. [Services Breakdown](#services-breakdown)
4. [Tech Stack](#tech-stack)
5. [Project Structure](#project-structure)
6. [Core Workflows](#core-workflows)
7. [Internal API Reference](#internal-api-reference)
8. [Data Models](#data-models)
9. [Telegram Seller Bot (`bot-service`)](#telegram-seller-bot-bot-service)
10. [Security Model](#security-model)
11. [Getting Started (Local Development)](#getting-started-local-development)
12. [Environment Variables Reference](#environment-variables-reference)
13. [Verification & Debugging Commands](#verification--debugging-commands)
14. [Troubleshooting Guide](#troubleshooting-guide)
15. [Planned / Out of Scope for MVP](#planned--out-of-scope-for-mvp)

---

## Overview & Key Features

- **Role-Based Web Application**: Unified Next.js interface supporting three user roles—**`BUYER`**, **`SELLER`**, and **`RIDER`**—with live synchronization across `/catalog`, `/orders`, and `/deliveries`.
- **Isolated Microservices**: Independent Node.js/TypeScript services (`catalog-service`, `order-service`, `delivery-service`, `bot-service`), each backed by its own logical MongoDB database.
- **Atomic Stock Management**: Safe stock reservation and rollback during order placement via `catalog-service` to prevent overselling.
- **Resilient Delivery Dispatch**: Moving an order to `READY_FOR_PICKUP` triggers idempotent delivery creation in `delivery-service`, rolling back the order status to `PREPARING` if the downstream call fails.
- **Rider Queue & Status Sync**: Riders view unassigned deliveries, atomically claim jobs, and push status updates (`OUT_FOR_DELIVERY` → `DELIVERED`) back to `order-service`.
- **Telegram Seller Bot**: Free, zero-ngrok Telegram integration using long polling (`grammy`) so sellers can link their account and publish new food items directly from chat.

---

## System Architecture

All inter-service HTTP calls authenticate using a shared `x-internal-key` header (`INTERNAL_SERVICE_KEY`), verified with constant-time comparison (`crypto.timingSafeEqual`).

```text
                        ┌──────────────────────────┐
                        │    Next.js Web Client    │
                        │   http://localhost:3000  │
                        │  (BUYER / SELLER / RIDER)│
                        └─────────────┬────────────┘
                                      │
          ┌───────────────────────────┼───────────────────────────┐
          ▼                           ▼                           ▼
┌───────────────────┐       ┌───────────────────┐       ┌───────────────────┐
│  catalog-service  │       │   order-service   │       │  delivery-service │
│    Port: 4002     │◄──────┤  (gharsa_orders)  ├──────►│    Port: 4004     │
│                   │       │                   │       │(gharsa_deliveries)│
└─────────▲─────────┘       └─────────▲─────────┘       └─────────┬─────────┘
          │                           │                           │
          │  POST /internal/items     │ PATCH /internal/orders/   │
          │                           │  :id/delivery-sync        │
          │                           └───────────────────────────┘
          │
┌─────────┴─────────┐       ┌───────────────────────────────────────────────┐
│    bot-service    │       │           Docker Infrastructure               │
│    Port: 4005     │       │  • gharsa-mongo    (MongoDB :27017)           │
│   (gharsa_bot)    │       │  • gharsa-redis    (Provisioned, unused)      │
│  Telegram Bot API │       │  • gharsa-rabbitmq (Provisioned, unused)      │
└───────────────────┘       └───────────────────────────────────────────────┘
```

---

## Services Breakdown

| Service | Port | Database | Responsibility |
| --- | --- | --- | --- |
| **Web Frontend** | `3000` | — | Next.js UI with role switching (`BUYER`, `SELLER`, `RIDER`) for `/catalog`, `/orders`, and `/deliveries`, plus live sync status. |
| **`catalog-service`** | `4002` | MongoDB | Food item CRUD, schema validation (`VEG`/`NON_VEG`, units, serving quantity), atomic stock reserve/release, and internal item creation. |
| **`order-service`** | — | `gharsa_orders` | Order lifecycle management, stock reservation orchestration, delivery dispatch on `READY_FOR_PICKUP`, and receiving delivery status syncs. |
| **`delivery-service`** | `4004` | `gharsa_deliveries` | Unassigned rider queue, idempotent delivery creation, geospatial-ready location schema (`2dsphere`), atomic claiming, and status sync back to `order-service`. |
| **`bot-service`** | `4005` | `gharsa_bot` | Telegram Bot (`grammy`, long polling) for linking seller accounts and creating catalog items via chat commands. |

---

## Tech Stack

- **Frontend**: Next.js (React, TypeScript)
- **Backend Services**: Node.js, TypeScript, Express, `tsx` (dev watch runner)
- **Database & ODM**: MongoDB, Mongoose (separate logical DB per service)
- **Bot Framework**: `grammy` (Telegram Bot API over long polling)
- **Infrastructure**: Docker (`gharsa-mongo`, `gharsa-redis`, `gharsa-rabbitmq`)
- **Package Manager**: `pnpm`

---

## Project Structure

```text
GharSa-2/
├── apps/
│   ├── bot-service/
│   │   ├── src/
│   │   │   ├── models/
│   │   │   │   └── TelegramLink.ts     # Maps telegramUserId -> sellerId
│   │   │   └── index.ts                # grammy bot commands (/start, /help, /myid, /link, /add)
│   │   ├── .env
│   │   └── package.json
│   ├── catalog-service/
│   │   └── src/
│   │       ├── models/
│   │       │   └── item.ts             # IItem schema, FoodType & ItemUnit enums
│   │       └── routes/
│   │           └── internal.route.ts   # /internal/stock/* and /internal/items
│   ├── delivery-service/
│   │   ├── src/
│   │   │   └── models/
│   │   │       └── Delivery.ts         # IDelivery schema, DeliveryStatus enum, 2dsphere index
│   │   └── .env
│   └── order-service/
│       └── .env
├── docker-compose.yml                  # MongoDB, Redis, RabbitMQ containers
└── README.md
```

---

## Core Workflows

### 1. Order Placement & Stock Reservation (`BUYER`)
1. A **`BUYER`** browses `/catalog` and places an order.
2. `order-service` calls `POST /internal/stock/reserve` on `catalog-service` with the requested `{ itemId, quantity }` array.
3. `catalog-service` atomically checks `{ _id: itemId, isAvailable: true, stock: { $gte: quantity } }` and decrements stock using `$inc`.
4. If any item in the batch fails (not found, unavailable, or insufficient stock), `catalog-service` automatically rolls back all previously decremented items in that batch.

### 2. Order Preparation & Delivery Dispatch (`SELLER` → `delivery-service`)
1. A **`SELLER`** opens `/orders` and steps the order through:
   `PLACED` → `CONFIRMED` → `PREPARING` → `READY_FOR_PICKUP`
2. When transitioning to `READY_FOR_PICKUP`, the seller supplies a **pickup address** (e.g., `Newtown, Kolkata`).
3. `order-service` calls `POST /internal/deliveries` on `delivery-service` (idempotent by `orderId`).
4. If `delivery-service` returns a non-`2xx` response or is unreachable, `order-service` keeps/rolls back the order to `PREPARING` so orders are never orphaned without a delivery record.

### 3. Rider Claim & Status Sync (`RIDER` → `order-service`)
1. A **`RIDER`** opens `/deliveries`. The frontend fetches **Available to Claim** (`status: "UNASSIGNED"`, `riderId: null`, sorted oldest-first).
2. The rider claims the delivery (`status` → `ASSIGNED`, `riderId` set, `assignedAt` recorded).
3. As the rider progresses the delivery (`PICKED_UP` / `OUT_FOR_DELIVERY` → `DELIVERED`), `delivery-service` syncs the state back to `order-service` via `PATCH /internal/orders/:id/delivery-sync`.

### 4. Telegram-Powered Catalog Addition (`SELLER` → `bot-service` → `catalog-service`)
1. The seller links their Telegram account once using `/link <sellerId>`.
2. `bot-service` stores the mapping `{ telegramUserId, sellerId }` in `gharsa_bot.telegramlinks`.
3. The seller sends `/add Name | Price | Stock [| Category | FoodType | Unit | Qty | Description]`.
4. `bot-service` validates the numeric inputs, applies defaults for omitted optional fields, and calls `POST /internal/items` on `catalog-service`.
5. On `201 Created`, the bot replies with the saved item summary and ID; the item appears immediately on `http://localhost:3000/catalog`.

---

## Internal API Reference

All `/internal/*` endpoints are protected by the `requireInternalKey` middleware, which compares `req.headers["x-internal-key"]` against `process.env.INTERNAL_SERVICE_KEY` using `crypto.timingSafeEqual`.

### `catalog-service` (`http://localhost:4002`)

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/internal/items` | Create a catalog item on behalf of a seller (used by `bot-service`). |
| `POST` | `/internal/stock/reserve` | Atomically reserve stock for an order batch with automatic rollback on failure. |
| `POST` | `/internal/stock/release` | Release previously reserved stock (e.g., on order cancellation). |

#### `POST /internal/items` Payload
```json
{
  "sellerId": "6b292a4325a92ddeffced4a5",
  "name": "Veg Momos",
  "price": 80,
  "stock": 15,
  "category": "snacks",
  "foodType": "VEG",
  "unit": "PLATE",
  "quantity": 6,
  "description": "Steamed with spicy chutney",
  "isAvailable": true,
  "imageUrl": ""
}
```
**Responses:** `201 Created` (`{ item }`), `400 Bad Request` (validation error), `401 Unauthorized` (missing/invalid `x-internal-key`).

#### `POST /internal/stock/reserve` Payload
```json
{
  "items": [
    { "itemId": "6b2f...", "quantity": 2 }
  ]
}
```
**Responses:** `200 OK` (`{ items: reserved }`), `400 Bad Request`, `404 Not Found`, `409 Conflict` (unavailable or insufficient stock).

### `delivery-service` (`http://localhost:4004`)

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/internal/deliveries` | Idempotently create an `UNASSIGNED` delivery document for an order. |
| `PATCH` | `/internal/deliveries/order/:orderId/cancel` | Cancel a delivery before pickup. |

### `order-service`

| Method | Endpoint | Description |
| --- | --- | --- |
| `PATCH` | `/internal/orders/:id/delivery-sync` | Sync rider assignment and delivery status from `delivery-service`. |

---

## Data Models

### `Item` (`catalog-service`)
- **`sellerId`** (`string`, required, indexed)
- **`name`** (`string`, required, trimmed)
- **`description`** (`string`, default `""`)
- **`price`** (`number`, required, `min: 0`)
- **`category`** (`string`, required, lowercased, indexed)
- **`foodType`** (`enum`: `VEG` | `NON_VEG`, required, indexed)
- **`unit`** (`enum`: `PLATE` | `BOWL` | `PIECE` | `PACK` | `KG` | `GRAM` | `LITRE` | `ML`, required)
- **`quantity`** (`number`, required, `min: 0.01`) — serving size per unit
- **`stock`** (`number`, required, `min: 0`, default `0`)
- **`isAvailable`** (`boolean`, default `true`, indexed)
- **`imageUrl`** (`string`, default `""`)

### `Delivery` (`delivery-service` → `gharsa_deliveries`)
- **`orderId`** (`string`, required, unique)
- **`sellerId`** (`string`, required, indexed)
- **`riderId`** (`string | null`, default `null`, indexed)
- **`pickupAddress`**, **`deliveryAddress`** (`string`, required)
- **`notes`** (`string`, default `""`)
- **`itemCount`** (`number`, required, `min: 1`)
- **`status`** (`enum`: `UNASSIGNED` | `ASSIGNED` | `PICKED_UP` | `DELIVERED` | `CANCELLED`, default `UNASSIGNED`, indexed)
- **`currentLocation`** (`{ type: "Point", coordinates: [lng, lat], updatedAt } | null`, `2dsphere` index)
- **`assignedAt`**, **`pickedUpAt`**, **`deliveredAt`** (`Date | null`)
- **Compound Index**: `{ status: 1, riderId: 1, createdAt: 1 }` for fast rider queue lookups.

### `TelegramLink` (`bot-service` → `gharsa_bot`)
- **`telegramUserId`** (`string`, required, unique, indexed)
- **`sellerId`** (`string`, required, indexed)

---

## Telegram Seller Bot (`bot-service`)

`bot-service` uses **`grammy`** with **long polling**, so no public HTTPS URL or `ngrok` tunnel is needed during local development.

### Creating Your Bot
1. Open Telegram and message **`@BotFather`**.
2. Run `/newbot`, choose a display name (e.g., `GharSa Seller Bot`), and a username ending in `bot`.
3. Copy the HTTP API Token into `apps/bot-service/.env` as `TELEGRAM_BOT_TOKEN` (no quotes, no `bot` prefix).
4. **Important**: Open your *own* bot's chat (via `@your_bot_username` or `/mybots` in BotFather) and click **Start**. Do not send `/link` or `/add` to `@BotFather`.

### Command Reference

| Command | Description |
| --- | --- |
| `/start` or `/help` | Shows usage instructions, units, and an example command. |
| `/myid` | Replies with your numeric Telegram user ID. |
| `/link <sellerId>` | Links your Telegram user ID to a valid MongoDB ObjectId `sellerId`. |
| `/add <fields>` | Adds a new item to your GharSa catalog via `POST /internal/items`. |

### `/add` Format
Minimum (3 pipe-separated fields):
```text
/add Name | Price | Stock
```
Full (8 pipe-separated fields):
```text
/add Name | Price | Stock | Category | VEG/NON_VEG | Unit | Qty | Description
```
**Defaults for omitted optional fields:**
- `Category`: `snacks`
- `FoodType`: `VEG`
- `Unit`: `PLATE`
- `Qty`: `1`
- `Description`: `""`

**Example:**
```text
/add Veg Momos | 80 | 15 | snacks | VEG | PLATE | 6 | Steamed with chutney
```

---

## Security Model

- **Shared Internal Secret**: Inter-service endpoints (`/internal/*`) require the `x-internal-key` header matching `INTERNAL_SERVICE_KEY`.
- **Timing-Safe Comparison**: Keys are compared with `crypto.timingSafeEqual` after length verification to mitigate timing attacks.
- **Database Isolation**: Each service uses a separate logical MongoDB database (`gharsa_orders`, `gharsa_deliveries`, `gharsa_bot`), preventing accidental cross-service writes.
- **Secret Hygiene**: Keep all `.env` files (especially `TELEGRAM_BOT_TOKEN`, `MONGO_URI`, and `INTERNAL_SERVICE_KEY`) out of version control.

---

## Getting Started (Local Development)

### Prerequisites
- **Node.js** & **`pnpm`**
- **Docker Desktop** (running `gharsa-mongo`)
- A **Telegram Bot Token** from `@BotFather`

### 1. Start Docker Infrastructure
Verify the MongoDB container is running:
```powershell
docker ps --format "{{.Names}}"
```
Expected output includes `gharsa-mongo` (alongside `gharsa-redis` and `gharsa-rabbitmq`).

### 2. Install `bot-service` Dependencies (First-Time Setup)
```powershell
mkdir apps\bot-service\src
cd apps\bot-service
pnpm init
pnpm add grammy dotenv mongoose
pnpm add -D typescript tsx @types/node
```
Ensure `apps/bot-service/package.json` includes:
```json
{
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts"
  }
}
```

### 3. Configure `.env` Files
Create or update the `.env` file for each service using the [Environment Variables Reference](#environment-variables-reference) below. Make sure **`INTERNAL_SERVICE_KEY`** is identical across all services.

### 4. Start All Services
Open separate terminals and run `pnpm run dev` in each service:
```powershell
cd "D:\web projects\GharSa-2\apps\catalog-service"  && pnpm run dev
cd "D:\web projects\GharSa-2\apps\order-service"    && pnpm run dev
cd "D:\web projects\GharSa-2\apps\delivery-service" && pnpm run dev
cd "D:\web projects\GharSa-2\apps\bot-service"      && pnpm run dev
```
Start the Next.js frontend and open `http://localhost:3000`.

---

## Environment Variables Reference

### `apps/bot-service/.env`
```env
PORT=4005
TELEGRAM_BOT_TOKEN=123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx
MONGO_URI=mongodb://admin:password123@localhost:27017/gharsa_bot?authSource=admin
CATALOG_SERVICE_URL=http://localhost:4002
INTERNAL_SERVICE_KEY=<your_shared_internal_service_key>
```

### `apps/delivery-service/.env`
```env
PORT=4004
MONGO_URI=mongodb://admin:password123@localhost:27017/gharsa_deliveries?authSource=admin
INTERNAL_SERVICE_KEY=<your_shared_internal_service_key>
```

### `apps/order-service/.env` & `apps/catalog-service/.env`
Ensure both include the exact same `INTERNAL_SERVICE_KEY` and point `MONGO_URI` to their respective MongoDB databases (`gharsa_orders` for `order-service`).

---

## Verification & Debugging Commands

### Check MongoDB Documents via Docker
If `mongosh` is not installed locally in your PATH, run it inside the `gharsa-mongo` container:

```powershell
# Inspect deliveries in gharsa_deliveries
docker exec -it gharsa-mongo mongosh "mongodb://admin:password123@localhost:27017/gharsa_deliveries?authSource=admin" --eval "db.deliveries.find().pretty()"

# Inspect Telegram account links in gharsa_bot
docker exec -it gharsa-mongo mongosh "mongodb://admin:password123@localhost:27017/gharsa_bot?authSource=admin" --eval "db.telegramlinks.find().pretty()"
```

### Verify `TELEGRAM_BOT_TOKEN` in `.env`
```powershell
Select-String -Path "apps\bot-service\.env" -Pattern "TELEGRAM_BOT_TOKEN"
```

---

## Troubleshooting Guide

| Symptom | Cause | Fix |
| --- | --- | --- |
| Order is `READY_FOR_PICKUP` on `/orders`, but `/deliveries` shows **No unassigned deliveries right now** | Delivery document was written to an older database (e.g., `gharsa`) before `delivery-service` was restarted onto `gharsa_deliveries`. | Place a new order as `BUYER` and step it to `READY_FOR_PICKUP` as `SELLER`, or align `MONGO_URI` in `apps/delivery-service/.env` and restart. |
| `GrammyError: Call to 'deleteWebhook' failed! (404: Not Found)` | `TELEGRAM_BOT_TOKEN` is invalid, still a placeholder, or has extra quotes/spaces. | Copy the exact token from `@BotFather` into `apps/bot-service/.env` (no quotes, no `bot` prefix) and restart `bot-service`. |
| Telegram replies `Unrecognized command. Say what?` | Commands like `/link` or `/add` were sent to **`@BotFather`** instead of your own bot. | Search for your bot's `@username` in Telegram, click **Start**, and send the commands there. |
| `401 Unauthorized: Invalid internal key` | Mismatch between `INTERNAL_SERVICE_KEY` across services or missing `x-internal-key` header. | Ensure every service's `.env` has the exact same `INTERNAL_SERVICE_KEY` and restart the affected services. |
| `Catalog service is unreachable right now` in Telegram | `catalog-service` isn't running, wasn't restarted after adding `POST /internal/items`, or `CATALOG_SERVICE_URL` is wrong. | Restart `catalog-service` and confirm `CATALOG_SERVICE_URL=http://localhost:4002` in `apps/bot-service/.env`. |

---

## Planned / Out of Scope for MVP

The following items are intentionally deferred for a future iteration:
- **Redis (`gharsa-redis`)**: Catalog caching, API rate limiting, and TTL-based one-time codes.
- **Customer Support**: Ticket / issue-reporting workflow across web and Telegram.
- **Bot Polish & Security Hardening**: One-time link codes generated from the web dashboard (replacing raw `/link <sellerId>`), Telegram photo uploads (`imageUrl`), stock/availability commands (`/items`, `/stock`, `/toggle`), and real-time order alerts in chat.
- **Cloud Deployment**: Hosting frontend (Vercel/Netlify), backend services (Render/Railway), and MongoDB Atlas.