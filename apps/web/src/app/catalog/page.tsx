"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";

interface CatalogItem {
  _id: string;
  sellerId: string;
  name: string;
  description: string;
  price: number;
  category: string;
  foodType: "VEG" | "NON_VEG";
  unit: "PLATE" | "BOWL" | "PIECE" | "PACK" | "KG" | "GRAM" | "LITRE" | "ML";
  quantity: number;
  stock: number;
  isAvailable: boolean;
  imageUrl?: string;
}

const UNITS = ["PLATE", "BOWL", "PIECE", "PACK", "KG", "GRAM", "LITRE", "ML"] as const;

export default function CatalogPage() {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [address, setAddress] = useState("Newtown, Kolkata");

  const [form, setForm] = useState({
    name: "",
    description: "",
    price: "",
    category: "meals",
    foodType: "VEG" as "VEG" | "NON_VEG",
    unit: "PLATE" as (typeof UNITS)[number],
    quantity: "1",
    stock: "10",
  });

  const loadItems = async () => {
    setError(null);
    try {
      const data = await apiFetch<CatalogItem[] | { items: CatalogItem[] }>("/api/catalog/items");
      setItems(Array.isArray(data) ? data : data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load catalog");
    }
  };

  useEffect(() => {
    loadItems();
  }, []);

  const createItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    try {
      await apiFetch("/api/catalog/items", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          description: form.description,
          price: Number(form.price),
          category: form.category,
          foodType: form.foodType,
          unit: form.unit,
          quantity: Number(form.quantity),
          stock: Number(form.stock),
          isAvailable: true,
        }),
      });
      setMsg("Item added");
      setForm((f) => ({ ...f, name: "", description: "", price: "" }));
      loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add item");
    }
  };

  const placeOrder = async (item: CatalogItem) => {
    setMsg(null);
    setError(null);
    try {
      await apiFetch("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          deliveryAddress: address.trim() || "Newtown, Kolkata",
          items: [{ itemId: item._id, quantity: 1 }],
        }),
      });
      setMsg(`Order placed for ${item.name}`);
      loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to place order");
    }
  };

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Catalog</h1>
        <div className="flex gap-2 text-sm">
          <Link href="/" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Dashboard
          </Link>
          <Link href="/orders" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Orders
          </Link>
          <Link href="/deliveries" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Deliveries
          </Link>
        </div>
      </div>

      {/* Telegram Seller Bot Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-900/60 bg-sky-950/40 px-4 py-3 text-sm text-sky-200">
        <p>
          You can also add the items using the telegram bot i.e{" "}
          <span className="font-semibold text-white">GharSa Seller Bot</span>
        </p>
        <a
          href="https://t.me/gharsa_seller_bot"
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg border border-sky-700/60 bg-sky-900/40 px-3 py-1 text-xs font-medium text-sky-200 hover:bg-sky-800/60"
        >
          Open Bot →
        </a>
      </div>

      <form onSubmit={createItem} className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="text-sm font-medium text-neutral-300">Add Item (POST /api/catalog/items)</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <input
            required
            placeholder="Name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          />
          <input
            required
            type="number"
            min="0"
            placeholder="Price (₹)"
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          />
          <input
            required
            placeholder="Category"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          />
          <select
            value={form.foodType}
            onChange={(e) => setForm({ ...form, foodType: e.target.value as "VEG" | "NON_VEG" })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          >
            <option value="VEG">VEG</option>
            <option value="NON_VEG">NON_VEG</option>
          </select>
          <select
            value={form.unit}
            onChange={(e) => setForm({ ...form, unit: e.target.value as (typeof UNITS)[number] })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
          <input
            required
            type="number"
            min="0.01"
            step="0.01"
            placeholder="Serving Qty"
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          />
          <input
            required
            type="number"
            min="0"
            placeholder="Stock"
            value={form.stock}
            onChange={(e) => setForm({ ...form, stock: e.target.value })}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          />
          <input
            placeholder="Description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="col-span-2 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm"
          />
        </div>
        <button type="submit" className="rounded-lg bg-white px-4 py-1.5 text-sm font-medium text-black hover:bg-neutral-200">
          Add Item
        </button>
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </form>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-neutral-300">Items</h2>
          <input
            placeholder="Delivery address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-60 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1 text-xs"
          />
        </div>

        {items.length === 0 ? (
          <p className="text-sm text-neutral-500">No items found.</p>
        ) : (
          items.map((item) => (
            <div key={item._id} className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-900 p-4">
              <div>
                <p className="font-medium">
                  {item.name}{" "}
                  <span className={`ml-1 text-xs ${item.foodType === "VEG" ? "text-emerald-400" : "text-red-400"}`}>
                    {item.foodType}
                  </span>
                </p>
                <p className="text-xs text-neutral-400">
                  {item.category} · {item.quantity} {item.unit} · Stock: {item.stock}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <p className="text-sm font-semibold">₹{item.price}</p>
                <button
                  type="button"
                  onClick={() => placeOrder(item)}
                  className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-xs font-medium hover:bg-neutral-800"
                >
                  Place Order
                </button>
              </div>
            </div>
          ))
        )}
      </section>
    </main>
  );
}