/**
 * MCP-01 / MCP-02 HTTP contract: routing, discovery metadata, pre-dispatch
 * guards and the end-to-end 2026-07-28 path through the real SDK handler,
 * driven by the official SDK client where possible.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { rateLimitKey } from "../../src/core/rate-limit.ts";
import {
  ALLOWED_ORIGIN,
  MAX_BODY,
  PUBLIC_HOST,
  RESOURCE_URL,
  connectClient,
  createHarness,
  httpConfig,
  makeKey,
  mcpRequest,
  mint,
  modernBody,
  readError,
  readToolNames,
  verifierFor,
  type Harness,
  type KeyMaterial,
} from "../helpers/auth-fixtures.ts";

let key: KeyMaterial;
let token: string;

beforeAll(async () => {
  key = await makeKey("k1");
  token = await mint({ key });
});

function harness(options: { allowRequests?: number } = {}): Harness {
  return createHarness({ verifier: verifierFor(key), ...options });
}

function get(path: string, headers: Record<string, string> = {}, method = "GET"): Request {
  return new Request(`https://mcp.test.invalid${path}`, { method, headers: { host: PUBLIC_HOST, ...headers } });
}

function expectHardened(response: Response): void {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("x-correlation-id")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
}

function expectNothingDispatched(h: Harness): void {
  expect(h.counters).toEqual({ chain: 0, backend: 0, serverFactory: 0, toolCalls: 0 });
}

describe("discovery and health", () => {
  it.each(["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"])(
    "serves RFC 9728 metadata at %s without auth",
    async (path) => {
      const h = harness();
      const response = await h.app.fetch(get(path));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expectHardened(response);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(await response.json()).toEqual({
        resource: RESOURCE_URL,
        authorization_servers: ["https://issuer.test.invalid"],
        scopes_supported: ["atp:read", "atp:preflight", "atp:execute"],
        bearer_methods_supported: ["header"],
        resource_name: "ATP MCP Server",
      });
    },
  );

  it("healthz is unauthenticated, constant and leaks no version", async () => {
    const h = harness();
    const response = await h.app.fetch(get("/healthz", { host: "10.0.0.7:8080" }));
    expect(response.status).toBe(200);
    expectHardened(response);
    const text = await response.text();
    expect(text).toBe('{"status":"ok"}');
    expect(text).not.toContain("0.0.0-test");
    expectNothingDispatched(h);
  });

  it("healthz skips the Host check but reflects nothing and is never cacheable (no poisoning vector)", async () => {
    const h = harness();
    const bodies = new Set<string>();
    for (const host of ["evil.example", "10.0.0.7:8080", PUBLIC_HOST, "attacker.test:443"]) {
      const response = await h.app.fetch(get("/healthz", { host, "x-forwarded-host": "evil.example", "x-original-url": "/admin" }));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const names = [...response.headers.keys()].sort();
      expect(names).toEqual(
        ["cache-control", "content-security-policy", "content-type", "referrer-policy", "vary", "x-content-type-options", "x-correlation-id"].sort(),
      );
      const text = await response.text();
      for (const [, value] of response.headers) expect(value).not.toContain("evil");
      expect(text).not.toContain("evil");
      expect(text).not.toContain("attacker");
      bodies.add(text);
    }
    expect([...bodies]).toEqual(['{"status":"ok"}']);
    expectNothingDispatched(h);
  });

  it("unknown paths are 404 and wrong methods are 405 with Allow", async () => {
    const h = harness();
    const missing = await h.app.fetch(get("/admin"));
    expect(missing.status).toBe(404);
    expectHardened(missing);
    const getMcp = await h.app.fetch(get("/mcp"));
    expect(getMcp.status).toBe(405);
    expect(getMcp.headers.get("allow")).toBe("POST, OPTIONS");
    const deleteMcp = await h.app.fetch(get("/mcp", {}, "DELETE"));
    expect(deleteMcp.status).toBe(405);
    const postHealth = await h.app.fetch(new Request("https://mcp.test.invalid/healthz", { method: "POST", headers: { host: PUBLIC_HOST }, body: "{}" }));
    expect(postHealth.status).toBe(405);
    expect(postHealth.headers.get("allow")).toBe("GET, HEAD");
    expectNothingDispatched(h);
  });
});

describe("pre-dispatch guards (before auth)", () => {
  it("rejects a non-allow-listed Host with 403 before looking at the token", async () => {
    const h = harness();
    const response = await h.app.fetch(mcpRequest({ token, headers: { host: "rebind.attacker.invalid" } }));
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect((await readError(response)).message).toBe("HOST_NOT_ALLOWED");
    expect(h.audit.some((event) => event.event === "auth_denied")).toBe(false);
    expectNothingDispatched(h);
  });

  it("rejects a Host header with userinfo/path tricks", async () => {
    const h = harness();
    for (const host of [`evil@${PUBLIC_HOST}`, `${PUBLIC_HOST}/x`, `${PUBLIC_HOST}:99999x`]) {
      const response = await h.app.fetch(mcpRequest({ token, headers: { host } }));
      expect(response.status).toBe(403);
    }
    expectNothingDispatched(h);
  });

  it("rejects a present but unlisted Origin (including null) with 403 before auth", async () => {
    const h = harness();
    for (const origin of ["https://evil.test.invalid", "null", "https://app.test.invalid:8443", "http://app.test.invalid"]) {
      const response = await h.app.fetch(mcpRequest({ token, headers: { origin } }));
      expect(response.status).toBe(403);
      expect((await readError(response)).message).toBe("ORIGIN_NOT_ALLOWED");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(h.audit.some((event) => event.event === "auth_denied")).toBe(false);
    expectNothingDispatched(h);
  });

  it("answers CORS preflight only for an allow-listed origin and never allows credentials", async () => {
    const h = harness();
    const ok = await h.app.fetch(get("/mcp", { origin: ALLOWED_ORIGIN, "access-control-request-method": "POST" }, "OPTIONS"));
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(ok.headers.get("access-control-allow-credentials")).toBeNull();
    expect(ok.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    const bad = await h.app.fetch(get("/mcp", { origin: "https://evil.test.invalid" }, "OPTIONS"));
    expect(bad.status).toBe(403);
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
    const noOrigin = await h.app.fetch(get("/mcp", {}, "OPTIONS"));
    expect(noOrigin.status).toBe(405);
    expectNothingDispatched(h);
  });

  it("rejects a wrong content type with 415", async () => {
    const h = harness();
    const response = await h.app.fetch(mcpRequest({ token, headers: { "content-type": "text/plain" } }));
    expect(response.status).toBe(415);
    expectHardened(response);
    expectNothingDispatched(h);
  });

  it("rejects an oversized body with an honest Content-Length (413, before auth)", async () => {
    const h = harness();
    const body = " ".repeat(MAX_BODY + 1);
    const response = await h.app.fetch(mcpRequest({ token: "not-even-a-token", body, headers: { "content-length": String(body.length) } }));
    expect(response.status).toBe(413);
    expect(h.audit.some((event) => event.event === "auth_denied")).toBe(false);
    expectNothingDispatched(h);
  });

  it("rejects an oversized body that lies about its Content-Length (stream-counted)", async () => {
    const h = harness();
    const body = " ".repeat(MAX_BODY * 4);
    const response = await h.app.fetch(mcpRequest({ token, body, headers: { "content-length": "10" } }));
    expect(response.status).toBe(413);
    expectNothingDispatched(h);
  });

  it("rejects an oversized chunked body with no Content-Length", async () => {
    const h = harness();
    const chunk = new TextEncoder().encode(" ".repeat(1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 64) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: { host: PUBLIC_HOST, "content-type": "application/json", authorization: `Bearer ${token}` },
      body: stream,
      duplex: "half",
    };
    const request = new Request(RESOURCE_URL, init);
    const response = await h.app.fetch(request);
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(64);
    expectNothingDispatched(h);
  });

  it("rate limits per issuer|subject|client with 429 and Retry-After", async () => {
    const h = harness({ allowRequests: 1 });
    const first = await h.app.fetch(mcpRequest({ token }));
    expect(first.status).toBe(200);
    const second = await h.app.fetch(mcpRequest({ token }));
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("60");
    expectHardened(second);
    const sharedKey = rateLimitKey({ issuer: "https://issuer.test.invalid", subject: "user-123", clientId: "client-sinera" });
    expect(h.limiterKeys).toEqual([sharedKey, sharedKey]);
    expect(h.counters.serverFactory).toBe(1);
    const limited = h.audit.find((event) => event.reasonCode === "RATE_LIMITED");
    expect(limited).toMatchObject({ event: "http_rejected", clientId: "client-sinera", application: "sinera" });
  });
});

describe("MCP 2026-07-28 end to end", () => {
  it("the SDK client lists tools through every guard and the real SDK handler", async () => {
    const h = harness();
    const client = await connectClient(h.app, token);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["whoami_stub"]);
    const result = await client.callTool({ name: "whoami_stub", arguments: {} });
    expect(result.content).toEqual([{ type: "text", text: "sinera" }]);
    await client.close();
    expect(h.counters.toolCalls).toBe(1);
    // One fresh server instance and one fresh correlation id per HTTP request.
    expect(h.counters.serverFactory).toBeGreaterThanOrEqual(2);
    expect(new Set(h.correlationIds).size).toBe(h.correlationIds.length);
  });

  it("the application comes from the client registry, not from the request", async () => {
    const h = harness();
    const dashboardToken = await mint({ key, claims: { client_id: "client-dashboard" } });
    const response = await h.app.fetch(mcpRequest({ token: dashboardToken }));
    expect(response.status).toBe(200);
    expect(h.callers[0]).toMatchObject({ application: "dashboard", clientId: "client-dashboard", subject: "user-123" });
  });

  it("returns the correlation id handed to the server factory", async () => {
    const h = harness();
    const response = await h.app.fetch(mcpRequest({ token }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-correlation-id")).toBe(h.correlationIds[0]);
    expectHardened(response);
    expect(await readToolNames(response)).toEqual(["whoami_stub"]);
  });

  it("the raw bearer never reaches the SDK layer", async () => {
    const seen: string[] = [];
    const h = createHarness({
      verifier: {
        async verify(presented) {
          seen.push(presented);
          return verifierFor(key).verify(presented);
        },
      },
    });
    const response = await h.app.fetch(mcpRequest({ token }));
    expect(response.status).toBe(200);
    expect(seen).toEqual([token]);
    expect(JSON.stringify(h.callers)).not.toContain(token.split(".")[2]);
  });

  it("a legacy (pre-2026) initialize handshake gets the unsupported-protocol-version answer", async () => {
    const h = harness();
    const response = await h.app.fetch(
      mcpRequest({
        token,
        headers: { "mcp-protocol-version": "2025-11-25", "mcp-method": "initialize" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 0,
          method: "initialize",
          params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "old", version: "1" } },
        }),
      }),
    );
    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe(-32022);
    expect(error.data?.["supported"]).toEqual(["2026-07-28"]);
    expect(h.counters.toolCalls).toBe(0);
    expect(h.counters.serverFactory).toBe(0);
  });

  it("the SDK client in legacy mode fails to connect", async () => {
    const h = harness();
    await expect(connectClient(h.app, token, "legacy")).rejects.toThrow(/Unsupported protocol version/);
    expect(h.counters.toolCalls).toBe(0);
  });

  it("an unauthenticated SDK client is refused with a discoverable challenge", async () => {
    const h = harness();
    await expect(connectClient(h.app, undefined)).rejects.toThrow();
    const denial = h.audit.find((event) => event.event === "auth_denied");
    expect(denial?.reasonCode).toBe("TOKEN_MISSING");
    expectNothingDispatched(h);
  });

  it("malformed JSON is answered by the SDK, not by a crash", async () => {
    const h = harness();
    const response = await h.app.fetch(mcpRequest({ token, body: "{not json" }));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expectHardened(response);
    expect(h.counters.toolCalls).toBe(0);
  });

  it("an allow-listed browser origin gets exactly its own origin echoed", async () => {
    const h = harness();
    const response = await h.app.fetch(mcpRequest({ token, headers: { origin: ALLOWED_ORIGIN } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(response.headers.get("vary")).toContain("Origin");
  });

  it("raw modern tools/list body shape matches what the SDK client sends", () => {
    expect(JSON.parse(modernBody("tools/list"))).toMatchObject({ method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } });
  });
});

describe("failure containment", () => {
  it("a verifier outage is a 503 without a challenge and dispatches nothing", async () => {
    const h = createHarness({
      verifier: {
        verify: async () => {
          throw new Error("jwks host unreachable: secret-ish detail");
        },
      },
    });
    const response = await h.app.fetch(mcpRequest({ token }));
    expect(response.status).toBe(503);
    expect(response.headers.get("www-authenticate")).toBeNull();
    const text = await response.text();
    expect(text).not.toContain("unreachable");
    expectNothingDispatched(h);
  });

  it("a throwing rate limiter fails closed with 429 and nothing dispatched", async () => {
    const h = createHarness({
      verifier: verifierFor(key),
      rateLimiter: {
        tryConsume: () => {
          throw new Error("boom: limiter detail");
        },
      },
    });
    const response = await h.app.fetch(mcpRequest({ token }));
    expect(response.status).toBe(429);
    expectHardened(response);
    expect(await response.text()).not.toContain("boom");
    expectNothingDispatched(h);
  });

  it("an unexpected internal error becomes a generic 500 with the correlation id", async () => {
    // A configuration accessor that throws simulates an unknown failure inside dispatch.
    const base = httpConfig();
    const config = Object.defineProperty({ ...base }, "allowedHosts", {
      get: () => {
        throw new Error("boom: internal detail");
      },
    });
    const h = createHarness({ verifier: verifierFor(key), config });
    const response = await h.app.fetch(mcpRequest({ token }));
    expect(response.status).toBe(500);
    expectHardened(response);
    const error = await readError(response);
    expect(error.message).toBe("INTERNAL_ERROR");
    expect(error.data?.["correlationId"]).toBe(response.headers.get("x-correlation-id"));
    expect(JSON.stringify(error)).not.toContain("boom");
    expectNothingDispatched(h);
  });
});

describe("real tool catalog", () => {
  it("tools/list through the real createAtpMcpServer succeeds end to end with zero downstream calls", async () => {
    const h = createHarness({ verifier: verifierFor(key), realServer: true });
    const client = await connectClient(h.app, token);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.map((tool) => tool.name)).not.toContain("whoami_stub");
    expect(h.counters.chain).toBe(0);
    expect(h.counters.backend).toBe(0);
  });
});
