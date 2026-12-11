import path from "node:path";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import type { NextConfig } from "next";

export default function config(phase: string): NextConfig {
  return {
    // The project root, so a stray lockfile in a parent folder can't confuse build tracing.
    outputFileTracingRoot: path.join(__dirname),
    // Each kind of server gets its own build folder, so `npm run dev` and the production
    // server (`npm start`) can run side by side without overwriting each other's files.
    // NEXT_DIST_DIR lets the E2E server use a third one.
    distDir: process.env.NEXT_DIST_DIR ?? (phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next"),
    // Selfies, employee photos (2 MB) and Excel uploads (10 MB) travel through server actions.
    experimental: {
      serverActions: { bodySizeLimit: "11mb" },
      // A page seen in the last 30 s opens again without asking the server (tabs, back and forth
      // in the menu). Saves and live updates still clear it, so nothing stale lingers.
      staleTimes: { dynamic: 30 },
    },
    // `npm run dev` opened from a phone or another PC on the same Wi-Fi (http://192.168.x.x:6001).
    // Next 16 blocks dev-only resources such as hot reload for any other host. Development only.
    allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
    poweredByHeader: false,
    // Security headers on every response: no framing by other sites (clickjacking on the punch and
    // approval buttons), no content sniffing, no full URLs leaking to other sites, HTTPS only.
    async headers() {
      return [
        {
          source: "/:path*",
          headers: [
            { key: "X-Frame-Options", value: "DENY" },
            // The floor for every answer (API, files). Pages also get the full policy with a nonce
            // from proxy.ts (lib/csp.ts); browsers enforce both, and they agree.
            { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "Referrer-Policy", value: "same-origin" },
            { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
            // Browsers ignore this over plain http (localhost), so it is safe in development. Two years.
            { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
            // No other site's window keeps a handle on ours, and no other site may embed our files.
            { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
            { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
            { key: "Origin-Agent-Cluster", value: "?1" },
            { key: "X-DNS-Prefetch-Control", value: "off" },
            { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
          ],
        },
      ];
    },
  };
}
