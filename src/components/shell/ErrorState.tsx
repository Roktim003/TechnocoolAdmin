"use client";

import { startTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import styles from "./PageStates.module.css";

/** Shown by the error boundaries when a page could not be rendered (e.g. the database did not answer). */
export function ErrorState({ reset }: { reset: () => void }) {
  const router = useRouter();
  return (
    <section className={styles.tile} role="alert">
      <p className={`${styles.eyebrow} ${styles.error}`}>Error</p>
      <h2 className={styles.heading}>Something went wrong while opening this page.</h2>
      <p className={styles.text}>This is usually temporary. Wait a moment and try again.</p>
      <Button
        type="button"
        onClick={() =>
          startTransition(() => {
            router.refresh();
            reset();
          })
        }
      >
        Try again
      </Button>
    </section>
  );
}
