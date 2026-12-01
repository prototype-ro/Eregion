import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { api, ApiError } from "./api.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/**
 * A server that never answers, but stops waiting when the request is aborted, as a real fetch does. Like a real open
 * connection it keeps Node running meanwhile: AbortSignal.timeout's own timer does not, so on Node 22 the test run
 * would end before the time limit fires.
 */
function neverAnswers(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      const openConnection = setTimeout(() => {}, 10_000);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(openConnection);
        reject(init.signal?.reason);
      });
    })) as typeof fetch;
}

test("a request with a time limit gives up and says the server is slow", async () => {
  globalThis.fetch = neverAnswers();
  await assert.rejects(api("/api/auth/register", { method: "POST", body: {}, timeoutMs: 30 }), (err: unknown) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 0);
    assert.match(err.message, /taking too long/);
    return true;
  });
});

test("a network failure still reads as the server being unreachable", async () => {
  globalThis.fetch = (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
  await assert.rejects(api("/api/health", { timeoutMs: 1000 }), (err: unknown) => {
    assert.ok(err instanceof ApiError);
    assert.match(err.message, /Cannot reach the server/);
    return true;
  });
});

test("a quick answer is read as usual", async () => {
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ status: "ok" }), { status: 200 }))) as typeof fetch;
  assert.deepEqual(await api<{ status: string }>("/api/health", { timeoutMs: 1000 }), { status: "ok" });
});
