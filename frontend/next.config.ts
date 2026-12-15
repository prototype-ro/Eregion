import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

// What the browser may load. Scripts and styles need 'unsafe-inline' for the data Next puts in the page and
// the theme script that runs before first paint. Development also needs eval and a socket for hot reload.
// The play bridge is a WebSocket on another origin: the table may connect to it and nowhere else.
const bridge = (() => {
  try {
    return process.env.NEXT_PUBLIC_PLAY_BRIDGE_URL ? ` ${new URL(process.env.NEXT_PUBLIC_PLAY_BRIDGE_URL).origin}` : "";
  } catch {
    return "";
  }
})();

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cards.scryfall.io",
  "font-src 'self' data:",
  // Scryfall too: the deck page reads a commander's art pixels (lib/artColor.ts) to colour its graphs.
  `connect-src 'self' https://cards.scryfall.io${bridge}${dev ? " ws: wss: blob:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(dev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Only over HTTPS, so a local http server is never told to insist on it.
  ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  // Sent with every page and asset. Kept here (not in proxy.ts) because the proxy only runs for /api.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  poweredByHeader: false,
  // Next's own corner badge (build status and issues) is hidden so the site looks as visitors see it. Errors still
  // open the full-screen overlay when they happen. The owner's own tools switch on with Ctrl+Shift+D (DevTools.tsx).
  devIndicators: false,
  // Next blocks its development resources (hot reload, hydration) for any host but localhost, which leaves a page opened on 127.0.0.1
  // a static shell with no developer tools. Development only: it has no effect on a production build.
  allowedDevOrigins: ["127.0.0.1"],
  // A self-contained server for the Docker image. Vercel builds its own output, so it is left out there.
  output: process.env.VERCEL ? undefined : "standalone",
  images: {
    // Card art comes from Scryfall's CDN, which is already optimized and refuses requests
    // from Next's server-side image optimizer (it requires a User-Agent). Browsers load
    // the images directly instead.
    unoptimized: true,
    remotePatterns: [{ protocol: "https", hostname: "cards.scryfall.io" }],
  },
  experimental: {
    // Importing a long list can take a while on the backend. The default proxy limit is 30 seconds.
    proxyTimeout: 120_000,
    // Custom art uploads can be 10 MB, and the proxy only forwards this much of a body.
    proxyClientMaxBodySize: "12mb",
  },
};

export default nextConfig;
