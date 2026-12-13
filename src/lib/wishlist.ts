"use client";

import { useEffect, useState } from "react";

/**
 * Saved stays.
 * - Signed in: kept on the server (/api/wishlist), so they follow the guest to any device.
 * - Signed out: kept in this browser (a list of stay ids, no personal data). On the next
 *   sign-in they are moved to the account and the browser copy is cleared.
 * Every page using useWishlist() stays in sync through a window event.
 */
const KEY = "payana_wishlist";
const EVENT = "payana-wishlist-change";
const MAX = 100;

type Mode = "unknown" | "local" | "server";
let mode: Mode = "unknown";
let serverIds: string[] = [];
let loading: Promise<void> | null = null;

function readLocal(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^[\w-]{1,64}$/.test(x)).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

function writeLocal(ids: string[]) {
  try {
    if (ids.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX)));
  } catch {
    /* storage full or blocked: saving just doesn't persist */
  }
}

function notify() {
  window.dispatchEvent(new Event(EVENT));
}

export function readWishlist(): string[] {
  return mode === "server" ? serverIds : readLocal();
}

/** Works out whether the visitor is signed in, and moves browser saves to the account once. */
function load(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetch("/api/wishlist", { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        mode = "local";
        return;
      }
      let data = await res.json();
      const local = readLocal();
      if (local.length > 0) {
        const merged = await fetch("/api/wishlist", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ merge: local }),
        });
        if (merged.ok) {
          data = await merged.json();
          writeLocal([]);
        }
      }
      serverIds = Array.isArray(data?.ids) ? data.ids : [];
      mode = "server";
    } catch {
      mode = "local";
    } finally {
      notify();
    }
  })();
  return loading;
}

if (typeof window !== "undefined") {
  // Sign-in or sign-out: check again.
  window.addEventListener("payana_guest_auth_changed", () => {
    loading = null;
    mode = "unknown";
    serverIds = [];
    load();
  });
}

export function toggleWishlist(id: string): boolean {
  const ids = readWishlist();
  const saved = ids.includes(id);
  const next = saved ? ids.filter((x) => x !== id) : [id, ...ids].slice(0, MAX);

  if (mode !== "server") {
    writeLocal(next);
    notify();
    return !saved;
  }

  // Show the change at once; put it back if the server refuses.
  const before = serverIds;
  serverIds = next;
  notify();
  fetch("/api/wishlist", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ propertyId: id, saved: !saved }),
  })
    .then((res) => {
      if (!res.ok) throw new Error("save failed");
    })
    .catch(() => {
      serverIds = before;
      notify();
    });
  return !saved;
}

export function useWishlist() {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setIds(readWishlist());
    sync();
    load();
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY && mode !== "server") sync();
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return { ids, isSaved: (id: string) => ids.includes(id), toggle: toggleWishlist };
}
