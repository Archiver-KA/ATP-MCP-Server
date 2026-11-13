/**
 * Recording fake `fetch` for the application-backend adapter tests. Every
 * invocation is recorded (URL, method, headers, body, redirect mode) BEFORE the
 * handler runs, so "zero requests" assertions are exact.
 */
import type { CallerAssertion } from "../../src/core/types.ts";

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly redirect: string | undefined;
  readonly signal: AbortSignal | undefined;
}

export type FakeHandler = (request: RecordedRequest) => Promise<Response> | Response;

export interface FakeFetch {
  readonly fetch: typeof globalThis.fetch;
  readonly requests: RecordedRequest[];
}

export function createFakeFetch(handler: FakeHandler): FakeFetch {
  const requests: RecordedRequest[] = [];
  async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body = typeof init?.body === "string" ? init.body : "";
    const recorded: RecordedRequest = {
      url,
      method: init?.method ?? "GET",
      headers,
      body,
      redirect: init?.redirect,
      signal: init?.signal ?? undefined,
    };
    requests.push(recorded);
    return handler(recorded);
  }
  return { fetch: fakeFetch, requests };
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function rawResponse(status: number, body: string, headers: Record<string, string>): Response {
  return new Response(body, { status, headers });
}

/** A response pretending to come from another URL (as after a followed redirect). */
export function withFinalUrl(response: Response, url: string, redirected = false): Response {
  Object.defineProperty(response, "url", { value: url });
  Object.defineProperty(response, "redirected", { value: redirected });
  return response;
}

/** Never resolves until the request signal aborts; then rejects like fetch does. */
export function hangUntilAborted(request: RecordedRequest): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = request.signal;
    if (signal === undefined) return;
    const fail = (): void => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal.aborted) fail();
    signal.addEventListener("abort", fail, { once: true });
  });
}

/** Streams `total` bytes of JSON-ish filler in chunks; records how many bytes were pulled. */
export function streamingResponse(total: number, chunk = 1024): { response: Response; pulled: () => number } {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= total) {
        controller.close();
        return;
      }
      const size = Math.min(chunk, total - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
  });
  return {
    response: new Response(stream, { status: 200, headers: { "content-type": "application/json" } }),
    pulled: () => sent,
  };
}

export const BASE_URL = "https://backend.example.test";
export const SERVICE_TOKEN = "svc-test-0123456789-ABCDEFGHIJ-service-credential";
/** Stand-in for the inbound MCP bearer. It must never appear in any outbound request. */
export const INBOUND_MCP_TOKEN = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJpbmJvdW5kIn0.inbound-mcp-signature-value";

export const CALLER: CallerAssertion = {
  issuer: "https://auth.example.test",
  subject: "user-123",
  clientId: "client-abc",
};

export const JOB_REF = "job.alpha-1";
export const SESSION_REF = "sess:root-7";
export const REQUEST_ID = "6f1c2a4e-8b7d-4c3e-9f10-1a2b3c4d5e6f";
export const HEX_A = `0x${"ab".repeat(32)}`;
export const HEX_B = `0x${"cd".repeat(32)}`;

export function jobBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobRef: JOB_REF,
    action: "PAY",
    kind: "SUBMITTED",
    upstreamCode: "SUBMITTED",
    atomId: null,
    transactionHash: null,
    observedAt: "2026-11-13T08:00:00Z",
    ...overrides,
  };
}

export function preflightBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobRef: JOB_REF,
    action: "ACCEPT",
    wouldSucceed: true,
    checks: [{ name: "SESSION_ACTIVE", passed: true, code: "OK_SESSION" }],
    observedAt: "2026-11-13T08:00:00.123Z",
    ...overrides,
  };
}

export function sessionBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { sessionRef: SESSION_REF, chainId: 97, sessionId: HEX_A, ...overrides };
}

export function envelope(code: string, retryable = false): Record<string, unknown> {
  return { error: { code, retryable } };
}

export async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}
