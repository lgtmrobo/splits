"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Every page is server-rendered from the database, but the client router
// keeps whatever it last rendered: an open tab (or a page restored by
// back/forward) never sees edits made on another device or tab until you
// navigate. Re-fetch the current route whenever the tab comes back into
// view, and periodically while it's visible. router.refresh() keeps client
// state (open forms, scroll), so this doesn't disturb in-progress edits.
const POLL_MS = 60_000;
const MIN_GAP_MS = 5_000;

export function LiveRefresh() {
  const router = useRouter();

  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      router.refresh();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        last = 0;
        refresh();
      }
    };

    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", onPageShow);
    const timer = window.setInterval(refresh, POLL_MS);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", onPageShow);
      window.clearInterval(timer);
    };
  }, [router]);

  return null;
}
