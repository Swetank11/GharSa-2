"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/ws";

interface OrderItem {
  itemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

interface Order {
  _id: string;
  buyerId: string;
  sellerId: string;
  riderId: string | null;
  items: OrderItem[];
  totalAmount: number;
  status: string;
  deliveryAddress: string;
  notes: string;
  createdAt: string;
}

const NEXT_STATUSES: Record<string, Record<string, string[]>> = {
  BUYER: {
    PENDING: ["CANCELLED"],
  },
  SELLER: {
    PENDING: ["CONFIRMED", "CANCELLED"],
    CONFIRMED: ["PREPARING", "CANCELLED"],
    PREPARING: ["READY_FOR_PICKUP"],
  },
};

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [role, setRole] = useState<string>("");
  const [pickupAddress, setPickupAddress] = useState("Newtown, Kolkata");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "closed">("connecting");

  const loadRole = useCallback(async () => {
    try {
      const data = await apiFetch<{ role?: string; user?: { role?: string } }>("/api/auth/me");
      setRole((data.user?.role ?? data.role ?? "").toUpperCase());
    } catch {
      setRole("");
    }
  }, []);

  const loadOrders = useCallback(async () => {
    setError(null);
    try {
      const data = await apiFetch<Order[] | { orders: Order[] }>("/api/orders");
      setOrders(Array.isArray(data) ? data : data.orders ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    }
  }, []);

  useEffect(() => {
    loadRole();
    loadOrders();
  }, [loadRole, loadOrders]);

  useEffect(() => {
    let active = true;
    const ws = new WebSocket(WS_URL);
    ws.onopen = () => active && setWsStatus("connected");
    ws.onmessage = () => {
      if (active) loadOrders();
    };
    ws.onclose = () => active && setWsStatus("closed");
    return () => {
      active = false;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000);
      }
    };
  }, [loadOrders]);

  const updateStatus = async (orderId: string, status: string) => {
    setMsg(null);
    setError(null);
    try {
      const body: Record<string, string> = { status };
      if (status === "READY_FOR_PICKUP") {
        body.pickupAddress = pickupAddress.trim() || "Newtown, Kolkata";
      }
      await apiFetch(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setMsg(`Order #${orderId.slice(-6)} → ${status}`);
      loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update status");
    }
  };

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Orders</h1>
          <p className="text-xs text-neutral-400">
            Role: <span className="text-neutral-200">{role || "unknown"}</span> · Live sync:{" "}
            <span className={wsStatus === "connected" ? "text-emerald-400" : "text-neutral-500"}>
              {wsStatus}
            </span>
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          <Link href="/" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Dashboard
          </Link>
          <Link href="/catalog" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Catalog
          </Link>
          <Link href="/deliveries" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Deliveries
          </Link>
        </div>
      </div>

      {role === "SELLER" && (
        <div className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-xs">
          <label className="text-neutral-400">Pickup address (for Ready for Pickup):</label>
          <input
            value={pickupAddress}
            onChange={(e) => setPickupAddress(e.target.value)}
            className="flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1 text-xs"
          />
        </div>
      )}

      {msg && <p className="text-xs text-emerald-400">{msg}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}

      <section className="space-y-3">
        {orders.length === 0 ? (
          <p className="text-sm text-neutral-500">No orders yet.</p>
        ) : (
          orders.map((order) => {
            const actions = NEXT_STATUSES[role]?.[order.status] ?? [];
            return (
              <div key={order._id} className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono text-neutral-400">#{order._id.slice(-6)}</span>
                  <span className="rounded-md border border-neutral-700 px-2 py-0.5 text-xs font-medium">
                    {order.status}
                  </span>
                </div>
                <ul className="space-y-1 text-sm">
                  {order.items.map((item) => (
                    <li key={item.itemId} className="flex justify-between text-neutral-300">
                      <span>{item.quantity}× {item.name}</span>
                      <span>₹{item.lineTotal}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between border-t border-neutral-800 pt-2 text-xs text-neutral-400">
                  <span>{order.deliveryAddress}</span>
                  <span className="text-sm font-semibold text-white">₹{order.totalAmount}</span>
                </div>

                {actions.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {actions.map((next) => (
                      <button
                        key={next}
                        type="button"
                        onClick={() => updateStatus(order._id, next)}
                        className={`rounded-lg border px-3 py-1 text-xs font-medium ${
                          next === "CANCELLED"
                            ? "border-red-900 text-red-400 hover:bg-red-950/40"
                            : "border-neutral-700 bg-neutral-950 hover:bg-neutral-800"
                        }`}
                      >
                        {next.replaceAll("_", " ")}
                      </button>
                    ))}
                  </div>
                )}

                {role === "RIDER" && (
                  <p className="text-xs text-neutral-500">
                    Update delivery status on the <Link href="/deliveries" className="underline hover:text-neutral-300">Deliveries</Link> page.
                  </p>
                )}
              </div>
            );
          })
        )}
      </section>
    </main>
  );
}