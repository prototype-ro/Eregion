export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;

  constructor(status: number, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

/**
 * For requests a person waits on, such as signing up: give up after this long and say so, instead of leaving the
 * button busy for good. Long enough for an API that was asleep to wake up (about a minute on a free host).
 */
export const PATIENT_TIMEOUT_MS = 90_000;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Give up after this many milliseconds. Without it a request waits as long as the server takes. */
  timeoutMs?: number;
}

const TOO_SLOW = "The server is taking too long to answer. It may be waking up: try again in a minute.";

function isTimeout(err: unknown): boolean {
  return err instanceof DOMException && err.name === "TimeoutError";
}

/**
 * Thin typed wrapper over fetch. Requests go to this site's own /api path, which Next forwards to the
 * backend, so the login cookie is first party and never visible to scripts. Errors arrive
 * as RFC 9457 problem details from the backend.
 */
export async function api<T>(path: string, { method = "GET", body, timeoutMs }: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  // A FormData body (file uploads) sets its own content type with the multipart boundary.
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      cache: "no-store",
      signal: timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeout(err)) throw new ApiError(0, TOO_SLOW);
    throw new ApiError(0, "Cannot reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    let message = response.statusText || "Request failed";
    let fields: Record<string, string> | undefined;
    try {
      const problem = await response.json();
      message = problem.detail ?? message;
      fields = problem.fields;
      // A server failure carries the id that finds it in the logs, worth quoting when writing in about it.
      if (problem.requestId) message = `${message} (reference ${String(problem.requestId).slice(0, 8)})`;
    } catch {
      // Not JSON, keep the status text. The host in front of the API answers a body that is too big with plain text.
      if (response.status === 413) message = "That file is too big to send. Try a smaller one.";
    }
    throw new ApiError(response.status, message, fields);
  }

  // Some answers, like 204 and 202, carry nothing to read.
  let text: string;
  try {
    text = await response.text();
  } catch (err) {
    if (isTimeout(err)) throw new ApiError(0, TOO_SLOW);
    throw err;
  }
  return (text ? JSON.parse(text) : undefined) as T;
}
