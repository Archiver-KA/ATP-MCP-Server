/**
 * End to end over the real composition: bounded execution request and the
 * execution-result readback, plus protocol-level rejections (legacy
 * handshake, unknown tool name echo).
 */
import { afterAll, describe, expect, it } from "vitest";
import { READ_METHODS } from "../../src/adapters/chain/rpc.ts";
import { SCOPES } from "../../src/core/types.ts";
import { CLIENT_SINERA, MAX_BODY, PUBLIC_HOST, RESOURCE_URL } from "../helpers/auth-fixtures.ts";
import {
  ABSENT_ATOM_ID,
  ALL_BACKENDS,
  ALL_CHAINS,
  ATOM_ID,
  BACKEND_SECRET,
  OWNED_JOB,
  REQUEST_ID,
  callTool,
  connect,
  createStack,
  egressViolations,
  errorOf,
  findLeaks,
  secretsOf,
  tokenFor,
  type Stack,
} from "../helpers/e2e-stack.ts";

const tokensSeen: string[] = [];
const EXEC_ARGS = { jobRef: OWNED_JOB, requestId: REQUEST_ID };

async function token(stack: Stack, scope: string): Promise<string> {
  const minted = await tokenFor(stack, CLIENT_SINERA, scope);
  tokensSeen.push(minted);
  return minted;
}

function expectClean(stack: Stack): void {
  expect(findLeaks([...stack.auditLines, ...stack.responseBodies], secretsOf(tokensSeen))).toEqual([]);
}

const paths = (stack: Stack) => stack.backend.requests.map((r) => new URL(r.url).pathname);

describe("e2e atp_request_authorized_execution", () => {
  it("a read-only token → FORBIDDEN with zero fetches", async () => {
    const stack = await createStack({ execution: true });
    const result = await callTool(stack, await token(stack, SCOPES.read), "atp_request_authorized_execution", EXEC_ARGS);
    expect(errorOf(result)).toMatchObject({ category: "FORBIDDEN", reasonCode: "INSUFFICIENT_SCOPE" });
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });

  it("gate off → BLOCKED_POLICY with zero fetches", async () => {
    const stack = await createStack({ execution: false });
    const result = await callTool(stack, await token(stack, SCOPES.execute), "atp_request_authorized_execution", EXEC_ARGS);
    expect(errorOf(result)).toMatchObject({ category: "BLOCKED_POLICY", reasonCode: "EXECUTION_DISABLED" });
    expect(stack.backend.requests).toHaveLength(0);
    expectClean(stack);
  });

  it("gate on + backend QUEUED → QUEUED ledger observation, exactly one outbound request", async () => {
    const stack = await createStack({ execution: true });
    const result = await callTool(stack, await token(stack, SCOPES.execute), "atp_request_authorized_execution", EXEC_ARGS);
    expect(result.isError).toBe(false);
    expect(result.structured).toMatchObject({
      status: "OBSERVED",
      source: "APPLICATION_LEDGER",
      requestId: REQUEST_ID,
      job: { jobRef: OWNED_JOB, kind: "QUEUED", upstreamCode: "QUEUED" },
    });
    expect(paths(stack)).toEqual(["/atp-mcp/v1/jobs/execute"]);
    expect(JSON.parse(stack.backend.requests[0]?.body ?? "{}")).toMatchObject({ jobRef: OWNED_JOB, requestId: REQUEST_ID });
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });

  it("backend timeout → RECONCILIATION_REQUIRED (not retry-safe) with exactly one outbound request", async () => {
    const stack = await createStack({ execution: true, backendTimeoutMs: 50 });
    stack.backendState.execute = "HANG";
    const result = await callTool(stack, await token(stack, SCOPES.execute), "atp_request_authorized_execution", EXEC_ARGS);
    expect(errorOf(result)).toMatchObject({ category: "RECONCILIATION_REQUIRED", reasonCode: "EXECUTION_OUTCOME_UNKNOWN", retrySafe: false });
    expect(paths(stack)).toEqual(["/atp-mcp/v1/jobs/execute"]);
    // The internal detail is audited (redacted sink) but never returned.
    expect(result.raw).not.toContain("timeout");
    expectClean(stack);
  });
});

describe("e2e atp_get_execution_result", () => {
  it("CONFIRMED + Atom present on chain → chainReadback ATOM_OBSERVED", async () => {
    const stack = await createStack();
    stack.backendState.result = "CONFIRMED_PRESENT";
    const result = await callTool(stack, await token(stack, SCOPES.read), "atp_get_execution_result", { jobRef: OWNED_JOB });
    expect(result.structured).toMatchObject({
      status: "OBSERVED",
      job: { kind: "CONFIRMED", atomId: ATOM_ID },
      chainReadback: { status: "ATOM_OBSERVED", atom: { atomId: ATOM_ID }, evidence: { finality: "FINALIZED", runtimeVerified: true } },
    });
    expect(paths(stack)).toEqual(["/atp-mcp/v1/jobs/result"]);
    expect(stack.chain.count("eth_call")).toBeGreaterThan(0);
    expectClean(stack);
  });

  it("CONFIRMED but Atom absent → ATOM_NOT_OBSERVED_AT_FINALIZED_BLOCK", async () => {
    const stack = await createStack();
    stack.backendState.result = "CONFIRMED_ABSENT";
    const result = await callTool(stack, await token(stack, SCOPES.read), "atp_get_execution_result", { jobRef: OWNED_JOB });
    expect(result.structured).toMatchObject({
      job: { kind: "CONFIRMED", atomId: ABSENT_ATOM_ID },
      chainReadback: { status: "ATOM_NOT_OBSERVED_AT_FINALIZED_BLOCK", atomId: ABSENT_ATOM_ID },
    });
    expect(paths(stack)).toEqual(["/atp-mcp/v1/jobs/result"]);
    expectClean(stack);
  });

  it("a backend response smuggling a secret field fails closed and the secret never surfaces", async () => {
    const stack = await createStack();
    stack.backendState.result = "SMUGGLED_SECRET";
    const result = await callTool(stack, await token(stack, SCOPES.read), "atp_get_execution_result", { jobRef: OWNED_JOB });
    expect(errorOf(result)).toMatchObject({ category: "DEPENDENCY_UNAVAILABLE", reasonCode: "BACKEND_RESPONSE_INVALID" });
    expect(stack.rpcCalls()).toBe(0);
    expect(result.raw).not.toContain(BACKEND_SECRET);
    expectClean(stack);
  });
});

describe("e2e protocol rejections", () => {
  it("a legacy (2025 handshake) client is rejected before any downstream call", async () => {
    const stack = await createStack();
    await expect(connect(stack, await token(stack, SCOPES.read), "legacy")).rejects.toThrow(/Unsupported protocol version/);
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });

  it("an unknown tool name is echoed only JSON-encoded inside a JSON-RPC error (no header/HTML injection), bounded by the body limit", async () => {
    const stack = await createStack();
    const bearer = await token(stack, SCOPES.read);
    const hostile = 'x"</script><img src=x onerror=1>\r\nX-Injected: 1';
    const request = (name: string) =>
      new Request(RESOURCE_URL, {
        method: "POST",
        headers: {
          host: PUBLIC_HOST,
          authorization: `Bearer ${bearer}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/call",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 7,
          method: "tools/call",
          params: {
            name,
            arguments: {},
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "raw", version: "0" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
    const response = await stack.app.fetch(request(hostile));
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("x-injected")).toBeNull();
    const text = await response.text();
    // Raw CR/LF never appear: JSON.stringify escapes them.
    expect(text).not.toMatch(/[\r\n]X-Injected/);
    const body: unknown = JSON.parse(text);
    const error = typeof body === "object" && body !== null ? Reflect.get(body, "error") : undefined;
    const message: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "message") : undefined;
    expect(typeof message).toBe("string");
    // Pinned SDK 2.4.0 behaviour: the name is echoed verbatim, but only as a JSON string value.
    expect(message).toContain(hostile);

    const oversized = await stack.app.fetch(request("n".repeat(MAX_BODY)));
    expect(oversized.status).toBe(413);
    expect(await oversized.text()).not.toContain("nnnnnnnn");
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });
});

afterAll(() => {
  expect(ALL_CHAINS.length).toBeGreaterThan(0);
  expect(ALL_BACKENDS.some((b) => b.requests.length > 0)).toBe(true);
  expect(egressViolations(READ_METHODS)).toEqual([]);
});
