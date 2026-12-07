"use client";

import { useEffect, useRef } from "react";

/** Placed inside the current Settings tab: on phones the tab strip scrolls sideways, so bring it into view. */
export function ScrollIntoView() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const strip = ref.current?.closest("ul");
    const tab = ref.current?.closest("li");
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return;
    // Scroll the strip only (never the page): centre the tab in it.
    const s = strip.getBoundingClientRect();
    const b = tab.getBoundingClientRect();
    strip.scrollTo({ left: strip.scrollLeft + (b.left - s.left) - (s.width - b.width) / 2 });
  }, []);
  return <span ref={ref} hidden />;
}
