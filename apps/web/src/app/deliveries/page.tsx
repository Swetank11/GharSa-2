"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/ws";

interface Delivery {
  _id: string;
  orderId: string;
  sellerId: string;
  riderId: string | null;
  pickupAddress: string;
  deliveryAddress: string;
  notes?: string;
  itemCount?: number;
  status: string;
  createdAt: string;
}

const NEXT_DELIVERY_STATUS: Record<string, string[]> = {
  ASSIGNED: ["PICKED_UP"],
  PICKED_UP: ["DELIVERED"],
};

export default function DeliveriesPage() {
  const [available, setAvailable] = useState<Delivery[]>([]);
  const [myDeliveries, setMyDeliveries] = useState<Delivery[]>([]);
  const [role, setRole] = useState<string>("");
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

  const loadDeliveries = useCallback(async () => {
    setError(null);
    try {
      const [mineRes, availRes] = await Promise.all([
        apiFetch<{ deliveries?: Delivery[] }>("/api/deliveries"),
        role === "RIDER"
          ? apiFetch<{ deliveries?: Delivery[] }>("/api/deliveries/available")
          : Promise.resolve({ deliveries: [] }),
      ]);
      setMyDeliveries(mineRes.deliveries ?? []);
      setAvailable(availRes.deliveries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load deliveries");
    }
  }, [role]);

  useEffect(() => {
    loadRole();
  }, [loadRole]);

  useEffect(() => {
    if (role) loadDeliveries();
  }, [role, loadDeliveries]);

  useEffect(() => {
    let active = true;
    const ws = new WebSocket(WS_URL);
    ws.onopen = () => active && setWsStatus("connected");
    ws.onmessage = () => {
      if (active && role) loadDeliveries();
    };
    ws.onclose = () => active && setWsStatus("closed");
    return () => {
      active = false;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000);
      }
    };
  }, [role, loadDeliveries]);

  const claimDelivery = async (deliveryId: string) => {
    setMsg(null);
    setError(null);
    try {
      await apiFetch(`/api/deliveries/${deliveryId}/claim`, {
        method: "PATCH",
      });
      setMsg(`Claimed delivery #${deliveryId.slice(-6)}`);
      loadDeliveries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to claim delivery");
    }
  };

  const updateStatus = async (deliveryId: string, status: string) => {
    setMsg(null);
    setError(null);
    try {
      await apiFetch(`/api/deliveries/${deliveryId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setMsg(`Delivery #${deliveryId.slice(-6)} → ${status}`);
      loadDeliveries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update delivery status");
    }
  };

  const renderCard = (d: Delivery, isAvailable: boolean) => {
    const actions = NEXT_DELIVERY_STATUS[d.status] ?? [];
    return (
      <div key={d._id} className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono text-neutral-400">
            Delivery #{d._id.slice(-6)} · Order #{d.orderId.slice(-6)}
          </span>
          <span className="rounded-md border border-neutral-700 px-2 py-0.5 text-xs font-medium">
            {d.status}
          </span>
        </div>

        <div className="space-y-1 text-xs text-neutral-300">
          <p><span className="text-neutral-500">Pickup:</span> {d.pickupAddress}</p>
          <p><span className="text-neutral-500">Drop:</span> {d.deliveryAddress}</p>
          {d.itemCount !== undefined && (
            <p><span className="text-neutral-500">Items:</span> {d.itemCount}</p>
          )}
          {d.notes && (
            <p><span className="text-neutral-500">Notes:</span> {d.notes}</p>
          )}
        </div>

        {role === "RIDER" && (
          <div className="flex flex-wrap gap-2 pt-1">
            {isAvailable ? (
              <button
                type="button"
                onClick={() => claimDelivery(d._id)}
                className="rounded-lg bg-white px-3 py-1 text-xs font-medium text-black hover:bg-neutral-200"
              >
                Claim Delivery
              </button>
            ) : (
              actions.map((next) => (
                <button
                  key={next}
                  type="button"
                  onClick={() => updateStatus(d._id, next)}
                  className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1 text-xs font-medium hover:bg-neutral-800"
                >
                  {next.replaceAll("_", " ")}
                </button>
              ))
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Deliveries</h1>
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
          <Link href="/orders" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Orders
          </Link>
        </div>
      </div>

      {role && role !== "RIDER" && role !== "SELLER" && (
        <p className="rounded-xl border border-amber-900/60 bg-amber-950/30 p-3 text-xs text-amber-300">
          Track your orders on the <Link href="/orders" className="underline">Orders</Link> page, or switch to <span className="font-semibold">RIDER</span> on the Dashboard to claim deliveries.
        </p>
      )}

      {msg && <p className="text-xs text-emerald-400">{msg}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}

      {role === "RIDER" && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-neutral-300">Available to Claim</h2>
          {available.length === 0 ? (
            <p className="text-xs text-neutral-500">No unassigned deliveries right now.</p>
          ) : (
            available.map((d) => renderCard(d, true))
          )}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-neutral-300">
          {role === "SELLER" ? "Seller Pickups" : "My Deliveries"}
        </h2>
        {myDeliveries.length === 0 ? (
          <p className="text-xs text-neutral-500">No deliveries yet.</p>
        ) : (
          myDeliveries.map((d) => renderCard(d, false))
        )}
      </section>
    </main>
  );
}