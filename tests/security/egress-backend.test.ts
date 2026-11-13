/**
 * SEC-01 / SEC-02 / AUTH-01 for the application backend adapter: no arbitrary
 * egress, no redirects, no token passthrough, no credential leakage.
 */
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { AtpError } from "../../src/core/errors.ts";
import type { ApplicationBackend } from "../../src/core/ports.ts";
import { createHttpApplicationBackend, OPERATION_PATHS } from "../../src/adapters/app/index.ts";
import {
  BASE_URL,
  CALLER,
  INBOUND_MCP_TOKEN,
  JOB_REF,
  REQUEST_ID,
  SERVICE_TOKEN,
  SESSION_REF,
  captureError,
  createFakeFetch,
  envelope,
  hangUntilAborted,
  jobBody,
  jsonResponse,
  preflightBody,
  sessionBody,
  withFinalUrl,
} from "../helpers/backend-fake.ts";
import type { FakeHandler, RecordedRequest } from "../helpers/backend-fake.ts";

function make(baseUrl: string, serviceToken = SERVICE_TOKEN): ApplicationBackend {
  return createHttpApplicationBackend({ application: "sinera", baseUrl, serviceToken, fetch: createFakeFetch(() => jsonResponse(200, jobBody())).fetch });
}

describe("constructor egress validation", () => {
  const rejected = [
    "http://backend.example.test",
    "http://10.0.0.1",
    "http://169.254.169.254",
    "http://localhost.evil.test",
    "http://[::1]",
    "https://user:pass@backend.example.test",
    "https://user@backend.example.test",
    "https://backend.example.test/?x=1",
    "https://backend.example.test/?",
    "https://backend.example.test/#frag",
    "https://backend.example.test/base/path",
    "ftp://backend.example.test",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "backend.example.test",
    "",
    "https://backend.example.test\r\nx: y",
    " https://backend.example.test",
  ];
  for (const url of rejected) {
    it(`rejects ${JSON.stringify(url)}`, () => {
      const error = (() => {
        try {
          make(url);
        } catch (e) {
          return e;
        }
        return undefined;
      })();
      expect(error).toBeInstanceOf(AtpError);
      if (error instanceof AtpError) {
        expect(error.category).toBe("BLOCKED_INTEGRATION");
        expect(error.reasonCode).toBe("SINERA_BACKEND_CONFIG_INVALID");
        expect(String(error.internalDetail)).not.toContain("pass");
      }
    });
  }

  it("accepts https origins and http only for localhost / 127.0.0.1", () => {
    for (const url of ["https://backend.example.test", "https://backend.example.test/", "https://backend.example.test:8443", "http://localhost:8787", "http://127.0.0.1:9000"]) {
      expect(make(url).available).toBe(true);
    }
  });

  it("rejects malformed service tokens and option ranges", () => {
    for (const token of ["", "short", "has space in the token value", "line\r\nbreak-0123456789abcdef", "tøken-0123456789abcdef"]) {
      expect(() => make(BASE_URL, token)).toThrow(AtpError);
    }
    const fetch = createFakeFetch(() => jsonResponse(200, jobBody())).fetch;
    expect(() => createHttpApplicationBackend({ application: "sinera", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch, timeoutMs: 0 })).toThrow(AtpError);
    expect(() => createHttpApplicationBackend({ application: "sinera", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch, maxResponseBytes: 10 })).toThrow(AtpError);
    // @ts-expect-error runtime value outside Application
    expect(() => createHttpApplicationBackend({ application: "evil", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch })).toThrow(AtpError);
  });
});

describe("request egress", () => {
  function setup(handler: FakeHandler = (req) => respondFor(req)) {
    const fake = createFakeFetch(handler);
    const backend = createHttpApplicationBackend({ application: "sinera", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch: fake.fetch, timeoutMs: 50 });
    return { fake, backend };
  }

  function respondFor(req: RecordedRequest): Response {
    if (req.url.endsWith("/sessions/resolve")) return jsonResponse(200, sessionBody());
    if (req.url.endsWith("/jobs/simulate")) return jsonResponse(200, preflightBody());
    return jsonResponse(200, jobBody());
  }

  async function callEverything(backend: ApplicationBackend, jobRef: string, sessionRef: string, requestId: string): Promise<void> {
    const calls = [
      backend.resolveSession(CALLER, sessionRef),
      backend.getExecutionAttempt(CALLER, jobRef),
      backend.simulateAuthorizedAction(CALLER, jobRef),
      backend.requestAuthorizedExecution(CALLER, { jobRef, requestId }),
      backend.getExecutionResult(CALLER, jobRef),
    ];
    await Promise.allSettled(calls);
  }

  it("only ever targets the configured origin and the five fixed paths", async () => {
    const { fake, backend } = setup();
    await callEverything(backend, JOB_REF, SESSION_REF, REQUEST_ID);
    expect(fake.requests).toHaveLength(5);
    const allowed = new Set(Object.values(OPERATION_PATHS).map((p) => `${BASE_URL}${p}`));
    for (const r of fake.requests) {
      expect(allowed.has(r.url)).toBe(true);
      expect(r.method).toBe("POST");
      expect(r.redirect).toBe("error");
    }
  });

  const hostile = [
    "https://evil.example/x",
    "//evil.example",
    "user@evil.example",
    "..",
    "../../admin",
    "job..x",
    "%2fadmin",
    "job%2F..%2Fadmin",
    "job\r\nHost: evil.example",
    "job\nAuthorization: Bearer x",
    "job\u0000",
    "job/../../x",
    "job?redirect=https://evil.example",
    "job#x",
    "\\\\evil.example\\x",
    "job\u2028x",
    "jаb",
  ];
  for (const ref of hostile) {
    it(`hostile reference ${JSON.stringify(ref)} is rejected before any request`, async () => {
      const { fake, backend } = setup();
      await callEverything(backend, ref, ref, ref.padEnd(8, "x"));
      expect(fake.requests).toHaveLength(0);
    });
  }

  it("redirect responses are errors and never followed", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const { fake, backend } = setup(() => new Response(null, { status, headers: { location: "https://evil.example/steal" } }));
      const error = await captureError(backend.getExecutionAttempt(CALLER, JOB_REF));
      expect(error).toBeInstanceOf(AtpError);
      expect(fake.requests).toHaveLength(1);
      expect(fake.requests[0]?.url.startsWith(BASE_URL)).toBe(true);
    }
  });

  it("a response whose final URL is on another origin is rejected", async () => {
    for (const final of ["https://evil.example/atp-mcp/v1/jobs/attempt", "http://backend.example.test/atp-mcp/v1/jobs/attempt", "https://backend.example.test:444/x"]) {
      const { backend } = setup(() => withFinalUrl(jsonResponse(200, jobBody()), final));
      const error = await captureError(backend.getExecutionAttempt(CALLER, JOB_REF));
      expect(error).toBeInstanceOf(AtpError);
      if (error instanceof AtpError) expect(error.reasonCode).toBe("BACKEND_RESPONSE_INVALID");
    }
    const same = setup(() => withFinalUrl(jsonResponse(200, jobBody()), `${BASE_URL}/atp-mcp/v1/jobs/attempt`));
    expect((await same.backend.getExecutionAttempt(CALLER, JOB_REF)).jobRef).toBe(JOB_REF);
  });

  it("outbound headers are exactly the allow-listed set, authorization is the service token only", async () => {
    const { fake, backend } = setup();
    await callEverything(backend, JOB_REF, SESSION_REF, REQUEST_ID);
    for (const r of fake.requests) {
      expect(Object.keys(r.headers).sort()).toEqual(["accept", "authorization", "content-type", "x-atp-mcp-request-id"]);
      expect(r.headers.authorization).toBe(`Bearer ${SERVICE_TOKEN}`);
      expect(r.headers["x-atp-mcp-request-id"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it("a valid correlation id is sent as x-atp-mcp-request-id on every method", async () => {
    const { fake, backend } = setup();
    const correlationId = crypto.randomUUID();
    const options = { correlationId };
    await Promise.allSettled([
      backend.resolveSession(CALLER, SESSION_REF, options),
      backend.getExecutionAttempt(CALLER, JOB_REF, options),
      backend.simulateAuthorizedAction(CALLER, JOB_REF, options),
      backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID }, options),
      backend.getExecutionResult(CALLER, JOB_REF, options),
    ]);
    expect(fake.requests).toHaveLength(5);
    for (const r of fake.requests) expect(r.headers["x-atp-mcp-request-id"]).toBe(correlationId);
  });

  it("an invalid correlation id is never sent; a fresh UUID is used instead", async () => {
    for (const bad of ["", "x\r\nX-Injected: 1", "../a", "a b", "é", "a".repeat(129), "-lead"]) {
      const { fake, backend } = setup();
      await backend.getExecutionAttempt(CALLER, JOB_REF, { correlationId: bad });
      expect(fake.requests).toHaveLength(1);
      const sent = fake.requests[0]?.headers["x-atp-mcp-request-id"];
      expect(sent).not.toBe(bad);
      expect(sent).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it("the inbound MCP token never appears in any outbound request, even if smuggled into the caller object", async () => {
    const { fake, backend } = setup();
    const smuggling = { ...CALLER, token: INBOUND_MCP_TOKEN, authorization: `Bearer ${INBOUND_MCP_TOKEN}`, headers: { authorization: INBOUND_MCP_TOKEN } };
    const calls = [
      backend.resolveSession(smuggling, SESSION_REF),
      backend.getExecutionAttempt(smuggling, JOB_REF),
      backend.simulateAuthorizedAction(smuggling, JOB_REF),
      backend.requestAuthorizedExecution(smuggling, { jobRef: JOB_REF, requestId: REQUEST_ID, token: INBOUND_MCP_TOKEN } as { jobRef: string; requestId: string }),
      backend.getExecutionResult(smuggling, JOB_REF),
    ];
    await Promise.allSettled(calls);
    expect(fake.requests).toHaveLength(5);
    for (const r of fake.requests) {
      const serialized = JSON.stringify(r);
      expect(serialized).not.toContain(INBOUND_MCP_TOKEN);
      expect(serialized).not.toContain("inbound-mcp-signature-value");
    }
  });
});

describe("service credential confidentiality", () => {
  it("is absent from JSON.stringify, util.inspect, String() and own properties", () => {
    const backend = make(BASE_URL);
    for (const rendering of [JSON.stringify(backend), inspect(backend, { depth: 10, showHidden: true, getters: true }), String(backend), Object.getOwnPropertyNames(backend).join(",")]) {
      expect(rendering).not.toContain(SERVICE_TOKEN);
      expect(rendering).not.toContain("svc-test");
    }
    expect(JSON.parse(JSON.stringify(backend))).toEqual({ application: "sinera", available: true });
  });

  it("is absent from every error produced by the adapter", async () => {
    const handlers: FakeHandler[] = [
      () => jsonResponse(401, envelope("SERVICE_UNAUTHENTICATED")),
      () => jsonResponse(500, envelope("INTERNAL_ERROR")),
      () => {
        throw new TypeError(`fetch failed for Bearer ${SERVICE_TOKEN}`);
      },
      hangUntilAborted,
      () => jsonResponse(200, { leak: SERVICE_TOKEN }),
    ];
    for (const handler of handlers) {
      const fake = createFakeFetch(handler);
      const backend = createHttpApplicationBackend({ application: "sinera", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch: fake.fetch, timeoutMs: 20 });
      for (const promise of [backend.getExecutionAttempt(CALLER, JOB_REF), backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID })]) {
        const error = await captureError(promise);
        expect(error).toBeInstanceOf(AtpError);
        const rendering = [
          String(error),
          JSON.stringify(error),
          inspect(error, { depth: 10, showHidden: true }),
          error instanceof AtpError ? String(error.internalDetail) : "",
          error instanceof Error ? String(error.stack) : "",
        ].join("\n");
        expect(rendering).not.toContain(SERVICE_TOKEN);
      }
    }
  });

  it("construction errors never echo the configured URL or token", () => {
    const secretUrl = "https://admin:hunter2-secret@backend.example.test";
    try {
      make(secretUrl, SERVICE_TOKEN);
    } catch (error) {
      const rendering = inspect(error, { depth: 10, showHidden: true });
      expect(rendering).not.toContain("hunter2");
      expect(rendering).not.toContain(SERVICE_TOKEN);
      return;
    }
    throw new Error("expected construction to fail");
  });
});
