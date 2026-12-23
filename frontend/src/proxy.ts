import { NextResponse, type NextRequest } from "next/server";
import { visitorAddress } from "@/lib/visitorAddress";

/**
 * Forwards /api to the backend. This reads BACKEND_URL when the server starts, unlike a rewrite in
 * next.config, which is fixed when the site is built. The same image can then run against any backend.
 * The browser only ever talks to this site, so the login cookie stays first party.
 *
 * When the site and the API run on different hosts (the site on Vercel), the API only sees this proxy's
 * address. EREGION_PROXY_SECRET, shared with the API, lets the proxy say who the visitor is: the API believes
 * X-Eregion-Client-Ip only when the secret comes with it, and turns away calls without it.
 */
export function proxy(request: NextRequest) {
  const backend = process.env.BACKEND_URL ?? "http://localhost:8080";
  const target = new URL(request.nextUrl.pathname + request.nextUrl.search, backend);
  const secret = process.env.EREGION_PROXY_SECRET;
  const tunnelled = tunnelOrigin(request);
  if (!secret && !tunnelled) return NextResponse.rewrite(target);

  const headers = new Headers(request.headers);
  // A page of this site opened through a Cloudflare tunnel sends its own tunnel address as Origin, which the API does not
  // know. The browser sets Origin and pages of other sites cannot fake it, so when it is the very address this request
  // came in on, it is one of our pages: the API is told the site's usual origin instead.
  if (tunnelled) headers.set("origin", process.env.EREGION_SITE_ORIGIN ?? "http://localhost:3000");
  if (!secret) return NextResponse.rewrite(target, { request: { headers } });
  headers.set("x-eregion-proxy", secret);
  const visitor = visitorAddress(request.headers);
  if (visitor) headers.set("x-eregion-client-ip", visitor);
  else headers.delete("x-eregion-client-ip");
  return NextResponse.rewrite(target, { request: { headers } });
}

/**
 * True when the request's Origin is the very address it arrived on and that address is a known alias of this site: an https
 * tunnel (*.trycloudflare.com), or 127.0.0.1 on this machine (a second sign-in beside localhost, to play both seats).
 */
function tunnelOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  if (host.endsWith(".trycloudflare.com")) return origin === `https://${host}`;
  if (host.startsWith("127.0.0.1:")) return origin === `http://${host}`;
  return false;
}

export const config = { matcher: "/api/:path*" };
