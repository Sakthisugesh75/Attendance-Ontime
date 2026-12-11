/**
 * Content Security Policy for pages, sent by the proxy (proxy.ts) with a fresh nonce on every request.
 * Only scripts carrying that nonce run (Next.js adds it to its own scripts, next-themes gets it from
 * the root layout); scripts they load are trusted through 'strict-dynamic'. Everything else the
 * pages use comes from this site, so every other source is 'self'.
 *
 * Styles allow 'unsafe-inline': React style attributes (chart sizes, progress bars) need it, and
 * a style can't run code.
 */
export function contentSecurityPolicy(nonce: string, dev = process.env.NODE_ENV !== "production"): string {
  return [
    "default-src 'self'",
    // Dev only: React's dev tools evaluate code, and hot reload talks over a websocket.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** 128 random bits, base64: a new one per request. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
