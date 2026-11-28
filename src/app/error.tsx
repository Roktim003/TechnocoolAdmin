"use client";

import { ErrorState } from "@/components/shell/ErrorState";

/** A layout failed (e.g. the session check could not reach the database), or a page outside the app shell. */
export default function RootError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState reset={reset} />;
}
