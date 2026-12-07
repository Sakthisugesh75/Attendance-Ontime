"use client";

import { Loader2 } from "lucide-react";
import { useLinkStatus } from "next/link";

/** Inside a Settings tab link: a small spinner while that tab is loading, so a click is answered at once. */
export function TabPending() {
  const { pending } = useLinkStatus();
  return pending ? <Loader2 aria-label="Loading" className="ml-auto size-4 shrink-0 animate-spin text-ink-3" /> : null;
}
