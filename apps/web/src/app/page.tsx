"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/ws";
const ROLES = ["BUYER", "SELLER", "RIDER"] as const;

export default function HomePage() {
  const router = useRouter();
  const [status, setStatus] = useState<"connecting" | "connected" | "closed">("connecting");
  const [wsError, setWsError] = useState<string | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [roleMsg, setRoleMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      if (!active) return;
      setStatus("connected");
      setWsError(null);
    };

    ws.onmessage = (e) => {
      if (!active) return;
      setEvents((prev) => [e.data, ...prev].slice(0, 20));
    };

    ws.onerror = () => {
      if (!active) return;
      setWsError("WebSocket handshake failed (check cookie/JWT or realtime-service logs)");
    };

    ws.onclose = (e) => {
      if (!active) return;
      setStatus("closed");
      if (e.code !== 1000) {
        setWsError(`Closed (code ${e.code}${e.reason ? `: ${e.reason}` : ""})`);
      }
    };

    return () => {
      active = false;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000);
      }
    };
  }, []);

  const switchRole = async (role: (typeof ROLES)[number]) => {
    setRoleMsg(null);
    try {
      await apiFetch("/api/auth/role", {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      setRoleMsg(`Role updated to ${role}`);
    } catch (err) {
      setRoleMsg(err instanceof Error ? err.message : "Failed to update role");
    }
  };

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">GharSa Dashboard</h1>
          <p className="text-sm text-neutral-400">
            WebSocket:{" "}
            <span
              className={
                status === "connected"
                  ? "text-emerald-400"
                  : status === "closed"
                  ? "text-red-400"
                  : "text-yellow-400"
              }
            >
              {status}
            </span>
          </p>
          {wsError && <p className="mt-1 text-xs text-red-400">{wsError}</p>}
        </div>

        <div className="flex flex-wrap gap-2 text-sm">
          <Link href="/catalog" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Catalog
          </Link>
          <Link href="/orders" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Orders
          </Link>
          <Link href="/deliveries" className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800">
            Deliveries
          </Link>
          <button
            type="button"
            onClick={() => router.push("/login")}
            className="rounded-lg border border-neutral-700 px-3 py-1.5 hover:bg-neutral-800"
          >
            Login
          </button>
        </div>
      </div>

      <section className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="text-sm font-medium text-neutral-300">Switch Role (PATCH /api/auth/role)</h2>
        <div className="flex gap-2">
          {ROLES.map((role) => (
            <button
              key={role}
              type="button"
              onClick={() => switchRole(role)}
              className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-xs font-medium hover:bg-neutral-800"
            >
              {role}
            </button>
          ))}
        </div>
        {roleMsg && <p className="text-xs text-neutral-400">{roleMsg}</p>}
      </section>

      <section className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="text-sm font-medium text-neutral-300">Live Events</h2>
        {events.length === 0 ? (
          <p className="text-xs text-neutral-500">Waiting for events from {WS_URL}...</p>
        ) : (
          <pre className="max-h-80 overflow-auto rounded-lg bg-neutral-950 p-3 text-xs text-neutral-300">
            {events.join("\n\n")}
          </pre>
        )}
      </section>
    </main>
  );
}