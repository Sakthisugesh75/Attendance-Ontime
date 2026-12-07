const FALLBACK = "/dashboard";

/**
 * The page to open after sign-in: a path on this site only, never another site.
 * Browsers read "\" as "/" and drop tabs and newlines, so "/\evil.com" or "/\t/evil.com"
 * would become "//evil.com". Anything with those, or that resolves off-site, gets the dashboard.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return FALLBACK;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return FALLBACK;
  try {
    const url = new URL(next, "https://same.invalid");
    if (url.origin !== "https://same.invalid") return FALLBACK;
    return url.pathname + url.search + url.hash;
  } catch {
    return FALLBACK;
  }
}
