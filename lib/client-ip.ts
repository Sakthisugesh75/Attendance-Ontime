/**
 * The visitor's address, for rate limits and the activity log.
 *
 * X-Forwarded-For reads "what the visitor sent, …, what each proxy added". The visitor can put
 * anything on the left, so only the entries added by our own proxies count: the one
 * TRUSTED_PROXY_HOPS places from the right. On cPanel (Apache + Passenger) that's 1, the default.
 * Behind Cloudflare as well, set it to 2. Set 0 when nothing sits in front of Node.
 */
export function clientIp(headers: Pick<Headers, "get">): string | null {
  const hops = trustedHops();
  if (hops === 0) return null;
  const list = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length) return list[Math.max(0, list.length - hops)]!.slice(0, 64);
  return headers.get("x-real-ip")?.trim().slice(0, 64) || null;
}

function trustedHops(): number {
  const n = Number(process.env.TRUSTED_PROXY_HOPS ?? 1);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1;
}
