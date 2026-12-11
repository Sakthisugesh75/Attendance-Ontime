"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { forwardRef, useRef, type ComponentProps } from "react";

/** How long a hover prefetch counts as fresh; matches `staleTimes.dynamic` in next.config.ts. */
const FRESH_MS = 30_000;

/**
 * A menu link that loads the whole page as soon as the pointer rests on it, it gets keyboard
 * focus or a finger touches it, so the page is usually ready by the time the click lands.
 * Plain `Link` only prefetches the loading skeleton of server-rendered pages.
 */
export const NavLink = forwardRef<HTMLAnchorElement, ComponentProps<typeof Link> & { href: string }>(function NavLink(
  { href, onMouseEnter, onFocus, onTouchStart, ...props },
  ref,
) {
  const router = useRouter();
  const last = useRef(0);
  const warm = () => {
    if (Date.now() - last.current < FRESH_MS) return;
    last.current = Date.now();
    router.prefetch(href);
  };
  return (
    <Link
      ref={ref}
      href={href}
      onMouseEnter={(e) => {
        warm();
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        warm();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        warm();
        onTouchStart?.(e);
      }}
      {...props}
    />
  );
});
