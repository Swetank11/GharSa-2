"use client";

import { useEffect, useRef } from "react";

export interface DomainEvent {
  eventId?: string;
  type: string;
  source?: string;
  occurredAt?: string;
  data?: Record<string, unknown>;
}

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:4000/ws";

export function useRealtimeEvents(
  enabled: boolean,
  onEvent: (event: DomainEvent) => void
) {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled) return;

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByUser = false;

    const connect = () => {
      ws = new WebSocket(WS_URL);

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as DomainEvent;
          onEventRef.current(parsed);
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!closedByUser) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();

    return () => {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled]);
}