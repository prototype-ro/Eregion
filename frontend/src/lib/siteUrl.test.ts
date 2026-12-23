import assert from "node:assert/strict";
import test from "node:test";
import { siteUrlFrom } from "./siteUrl.ts";

const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name.toLowerCase()] ?? null });

test("the site's address is SITE_URL, else the address the request came in on", () => {
  assert.equal(siteUrlFrom("https://eregion.example/", headers({ host: "other.example" })), "https://eregion.example");
  // Behind a quick tunnel: cloudflared passes the visitor's host on and says https.
  assert.equal(siteUrlFrom(undefined, headers({ host: "rapid-fox.trycloudflare.com", "x-forwarded-proto": "https" })), "https://rapid-fox.trycloudflare.com");
  assert.equal(siteUrlFrom(undefined, headers({ host: "rapid-fox.trycloudflare.com" })), "https://rapid-fox.trycloudflare.com");
  assert.equal(siteUrlFrom(undefined, headers({ "x-forwarded-host": "A.trycloudflare.com, b", host: "site:3000" })), "https://a.trycloudflare.com");
  assert.equal(siteUrlFrom(undefined, headers({ host: "localhost:3000" })), "http://localhost:3000");
  // Nothing usable: the local address, never a host that carries a path.
  assert.equal(siteUrlFrom(undefined, headers({ host: "evil.example/phish" })), "http://localhost:3000");
  assert.equal(siteUrlFrom(undefined, null), "http://localhost:3000");
});
