/**
 * HTTP envelope helpers: pre-dispatch guards and response hardening.
 * Pure functions over web-standard Request/Response so the app runs
 * unchanged on Node (via toNodeHandler) or a fetch-native runtime.
 */

export const CORRELATION_HEADER = "X-Correlation-Id";

/** Headers the MCP client SDK sends; the only ones a browser preflight may request. */
const CORS_ALLOWED_REQUEST_HEADERS = "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name";
const CORS_EXPOSED_HEADERS = `www-authenticate, retry-after, ${CORRELATION_HEADER.toLowerCase()}, mcp-protocol-version`;

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

/**
 * Re-wrap a response with the hardening headers, the correlation id and, only
 * for an allow-listed origin, CORS headers. Any CORS header produced further
 * down (e.g. by the SDK) is dropped first so our allow-list is the only CORS
 * policy in effect. Credentials are never allowed cross-origin.
 */
export function finalizeResponse(
  response: Response,
  correlationId: string,
  corsOrigin: string | undefined,
  preflightAllow?: readonly string[],
): Response {
  const headers = new Headers(response.headers);
  for (const name of [...headers.keys()]) {
    if (name.startsWith("access-control-")) headers.delete(name);
  }
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set(CORRELATION_HEADER, correlationId);
  if (corsOrigin !== undefined) {
    headers.set("access-control-allow-origin", corsOrigin);
    headers.set("access-control-expose-headers", CORS_EXPOSED_HEADERS);
    if (preflightAllow !== undefined) {
      headers.set("access-control-allow-methods", preflightAllow.join(", "));
      headers.set("access-control-allow-headers", CORS_ALLOWED_REQUEST_HEADERS);
      headers.set("access-control-max-age", "600");
    }
  }
  headers.append("vary", "Origin");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Transport-level rejection body. JSON-RPC error shape (as the SDK's own
 * host/origin guards use) so MCP clients can parse it; the message is a
 * stable reason code and never contains request data.
 */
export function rejection(status: number, reasonCode: string, correlationId: string, headers: Record<string, string> = {}): Response {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32000, message: reasonCode, data: { correlationId } } },
    { status, headers },
  );
}

const HOST_HEADER = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/;

/**
 * DNS-rebinding guard. Stricter than the SDK's `validateHostHeader` (which
 * parses `http://${host}` with the URL parser and so tolerates userinfo or
 * path fragments in the header): the header must be exactly host[:port].
 * Entries without a port match any port; entries with a port match exactly.
 */
export function hostAllowed(request: Request, allowedHosts: readonly string[]): boolean {
  const header = request.headers.get("host") ?? new URL(request.url).host;
  const host = header.toLowerCase();
  const match = HOST_HEADER.exec(host);
  if (match === null) return false;
  const hostname = match[1] === undefined ? host : host.slice(0, host.length - match[1].length - 1);
  return allowedHosts.some((entry) => entry === host || entry === hostname);
}

export type OriginCheck = { readonly ok: true; readonly origin: string | undefined } | { readonly ok: false };

/**
 * Absent Origin = non-browser client, allowed. A present Origin must equal an
 * allow-listed origin exactly (scheme, host and port); the opaque "null"
 * origin and anything unparsable is rejected.
 */
export function checkOrigin(request: Request, allowedOrigins: readonly string[]): OriginCheck {
  const origin = request.headers.get("origin");
  if (origin === null) return { ok: true, origin: undefined };
  return allowedOrigins.includes(origin) ? { ok: true, origin } : { ok: false };
}

export type BodyRead =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly status: 400 | 413; readonly reasonCode: string };

/**
 * Read the body counting actual bytes. Content-Length is only used to reject
 * early; it is never trusted as an upper bound (chunked bodies or a lying
 * header are cut off at the limit and the stream is cancelled).
 */
export async function readBoundedBody(request: Request, limit: number): Promise<BodyRead> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d{1,15}$/.test(declared)) return { ok: false, status: 400, reasonCode: "CONTENT_LENGTH_INVALID" };
    if (Number(declared) > limit) return { ok: false, status: 413, reasonCode: "BODY_TOO_LARGE" };
  }
  if (request.body === null) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, status: 413, reasonCode: "BODY_TOO_LARGE" };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/** Request headers that must not travel past the transport (credentials and hop-by-hop framing). */
const STRIPPED_FORWARD_HEADERS = ["authorization", "cookie", "proxy-authorization", "content-length", "transfer-encoding"];

/**
 * Rebuild the request for the SDK from the already-counted bytes. The bearer
 * is stripped: the SDK and the tool layer receive only the verified caller
 * (via authInfo), so no later code can read or forward the raw token.
 */
export function forwardableRequest(request: Request, bytes: Uint8Array): Request {
  const headers = new Headers(request.headers);
  for (const name of STRIPPED_FORWARD_HEADERS) headers.delete(name);
  return new Request(request.url, { method: request.method, headers, body: bytes, signal: request.signal });
}
