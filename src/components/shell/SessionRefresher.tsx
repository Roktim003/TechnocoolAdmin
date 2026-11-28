"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { refreshSession } from "@/lib/api-client";
import styles from "./AppShell.module.css";

/**
 * Rendered when the access cookie is missing or expired. The refresh cookie is scoped to
 * /api/v1/auth, so only the browser can use it: rotate it, then re-render the page.
 * `inline`: inside the app shell (a menu click re-renders only the page, not the layout).
 */
export function SessionRefresher({ inline = false }: { inline?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    let cancelled = false;
    refreshSession().then((ok) => {
      if (cancelled) return;
      if (ok) router.refresh();
      else router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    });
    return () => {
      cancelled = true;
    };
  }, [router]);
  return (
    <div className={inline ? `${styles.refreshing} ${styles.refreshingInline}` : styles.refreshing} role="status">
      Checking your session…
    </div>
  );
}
