"use client";

import { ErrorState } from "@/components/shell/ErrorState";

/** A page failed: the menu and top bar stay. */
export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState reset={reset} />;
}
