/**
 * The public address of the site, for absolute links in the sitemap and robots file.
 *
 * SITE_URL when set (a fixed domain). Otherwise the address the request came in on, so a site behind a Cloudflare quick
 * tunnel, whose random https://<name>.trycloudflare.com changes on every restart, links to itself without a rebuild or
 * a restart. cloudflared passes the visitor's Host on and says https in X-Forwarded-Proto.
 */
export async function siteUrl(): Promise<string> {
  const fixed = process.env.SITE_URL;
  if (fixed) return siteUrlFrom(fixed, null);
  // Not caught: reading the request is how Next knows to make the page per request instead of at build time.
  const { headers } = await import("next/headers");
  return siteUrlFrom(undefined, await headers());
}

/** The address from SITE_URL, else from the request's headers, else the local one. */
export function siteUrlFrom(fixed: string | undefined, headers: { get(name: string): string | null } | null): string {
  if (fixed) return fixed.replace(/\/+$/, "");
  const host = (headers?.get("x-forwarded-host") ?? headers?.get("host") ?? "").split(",")[0].trim().toLowerCase();
  // A host name and an optional port, nothing that could carry a path or a second address.
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/.test(host)) return "http://localhost:3000";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const forwarded = headers?.get("x-forwarded-proto")?.split(",")[0].trim();
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : local ? "http" : "https";
  return `${proto}://${host}`;
}
