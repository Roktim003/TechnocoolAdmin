"use client";

import { useEffect } from "react";
import { noteSessionExpiry, refreshSession, sessionExpiresAt } from "@/lib/api-client";

const CHECK_MS = 20_000;
/** Renew this long before the access cookie expires. */
const EARLY_MS = 90_000;
/** After a failed renewal, wait this long before trying again. */
const RETRY_MS = 60_000;

/**
 * Renews the access cookie shortly before it expires while the tab is visible, and at once when
 * the user comes back to the tab, so clicks rarely meet an expired session. (When one does, the
 * page renders `SessionRefresher`.)
 */
export function SessionKeeper({ secondsLeft }: { secondsLeft: number }) {
  useEffect(() => {
    noteSessionExpiry(secondsLeft);
    let notBefore = 0;
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() < notBefore) return;
      if (sessionExpiresAt() - Date.now() > EARLY_MS) return;
      void refreshSession().then((ok) => {
        if (!ok) notBefore = Date.now() + RETRY_MS;
      });
    };
    const timer = setInterval(check, CHECK_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [secondsLeft]);
  return null;
}
