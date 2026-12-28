"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { apiFetch } from "@/lib/api";

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (res: { credential: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, options: Record<string, string>) => void;
        };
      };
    };
  }
}

export default function LoginPage() {
  const router = useRouter();
  const btnRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [scriptLoaded, setScriptLoaded] = useState(false);

  const handleCredential = async (res: { credential: string }) => {
    setError(null);
    try {
      await apiFetch("/api/auth/google", {
        method: "POST",
        body: JSON.stringify({ idToken: res.credential, token: res.credential }),
      });
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    }
  };

  useEffect(() => {
    if (!scriptLoaded || !window.google || !btnRef.current) return;
    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: handleCredential,
    });
    window.google.accounts.id.renderButton(btnRef.current, {
      theme: "outline",
      size: "large",
      width: "320",
    });
  }, [scriptLoaded]);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onLoad={() => setScriptLoaded(true)}
      />

      <div className="w-full max-w-sm space-y-5 rounded-xl border border-neutral-800 bg-neutral-900 p-6">
        <div>
          <h1 className="text-xl font-semibold">Sign in to GharSa</h1>
          <p className="mt-1 text-sm text-neutral-400">
            Authenticates via Google OAuth through api-gateway (port 4000)
          </p>
        </div>

        <div ref={btnRef} className="flex justify-center" />

        {!GOOGLE_CLIENT_ID && (
          <p className="rounded-lg border border-yellow-900/60 bg-yellow-950/50 px-3 py-2 text-xs text-yellow-300">
            Missing NEXT_PUBLIC_GOOGLE_CLIENT_ID in apps/web/.env.local
          </p>
        )}

        {error && (
          <p className="rounded-lg border border-red-900/60 bg-red-950/50 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}