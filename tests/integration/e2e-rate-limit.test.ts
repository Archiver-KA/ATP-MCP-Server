/**
 * Rate limiting is charged once per request: the transport charges 1 for every
 * authenticated MCP request and the tool pipeline charges only the tool's
 * ADDITIONAL cost (rateCost − 1) under the same key (src/core/rate-limit.ts).
 * Real token-bucket limiter, real composition; one HTTP request per tool call.
 */
import { afterAll, describe, expect, it } from "vitest";
import { READ_METHODS } from "../../src/adapters/chain/rpc.ts";
import { SCOPES } from "../../src/core/types.ts";
import { TOOL_POLICIES } from "../../src/policy/index.ts";
import { CLIENT_SINERA, PUBLIC_HOST, RESOURCE_URL } from "../helpers/auth-fixtures.ts";
import { TEST_DEPLOYMENT } from "../helpers/chain-fake-rpc.ts";
import { ATOM_ID, OWNED_JOB, REQUEST_ID, createStack, egressViolations, findLeaks, secretsOf, tokenFor, type Stack } from "../helpers/e2e-stack.ts";

const CAPACITY = 10;
const CHEAP = { name: "atp_get_atom", args: { chainId: TEST_DEPLOYMENT.chainId, atomCore: TEST_DEPLOYMENT.atomCore, atomId: ATOM_ID } };
const EXECUTE = { name: "atp_request_authorized_execution", args: { jobRef: OWNED_JOB, requestId: REQUEST_ID } };

interface RawOutcome {
  readonly status: number;
  readonly isError: boolean | undefined;
  readonly structured: Record<string, unknown> | undefined;
}

async function rawCall(stack: Stack, bearer: string, tool: { name: string; args: Record<string, unknown> }): Promise<RawOutcome> {
  const response = await stack.app.fetch(
    new Request(RESOURCE_URL, {
      method: "POST",
      headers: {
        host: PUBLIC_HOST,
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": tool.name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: tool.name,
          arguments: tool.args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "raw", version: "0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );
  if (response.status !== 200) return { status: response.status, isError: undefined, structured: undefined };
  const body: unknown = await response.json();
  const result: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "result") : undefined;
  const isError: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "isError") : undefined;
  const structured: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "structuredContent") : undefined;
  return {
    status: 200,
    isError: isError === true,
    structured: typeof structured === "object" && structured !== null ? { ...structured } : undefined,
  };
}

describe("e2e rate limiting is charged exactly once per request", () => {
  it("the policy table still has the costs these scenarios rely on", () => {
    expect(TOOL_POLICIES.atp_get_atom.rateCost).toBe(1);
    expect(TOOL_POLICIES.atp_request_authorized_execution.rateCost).toBe(5);
  });

  it("4 cheap calls (4) + 1 execute (1 + 4) + 1 cheap call (1) drain a bucket of 10 exactly; the next request is a 429 with zero downstream calls", async () => {
    const stack = await createStack({ execution: true, rateLimitPerMinute: CAPACITY });
    const bearer = await tokenFor(stack, CLIENT_SINERA, `${SCOPES.read} ${SCOPES.execute}`);
    for (let i = 0; i < 4; i += 1) expect(await rawCall(stack, bearer, CHEAP)).toMatchObject({ status: 200, isError: false });
    expect(await rawCall(stack, bearer, EXECUTE)).toMatchObject({ status: 200, isError: false, structured: { status: "OBSERVED" } });
    expect(stack.backend.requests).toHaveLength(1);
    expect(await rawCall(stack, bearer, CHEAP)).toMatchObject({ status: 200, isError: false });

    const rpcBefore = stack.rpcCalls();
    expect((await rawCall(stack, bearer, CHEAP)).status).toBe(429);
    expect((await rawCall(stack, bearer, EXECUTE)).status).toBe(429);
    expect(stack.rpcCalls()).toBe(rpcBefore);
    expect(stack.backend.requests).toHaveLength(1);
    expect(findLeaks([...stack.auditLines, ...stack.responseBodies], secretsOf([bearer]))).toEqual([]);
  });

  it("a pipeline denial of the additional cost makes zero backend calls and does not consume it", async () => {
    const stack = await createStack({ execution: true, rateLimitPerMinute: CAPACITY });
    const bearer = await tokenFor(stack, CLIENT_SINERA, `${SCOPES.read} ${SCOPES.execute}`);
    for (let i = 0; i < 6; i += 1) expect(await rawCall(stack, bearer, CHEAP)).toMatchObject({ status: 200, isError: false });
    // 4 left: transport takes 1 (3 left), the pipeline needs 4 more → RATE_LIMITED inside the tool result.
    const denied = await rawCall(stack, bearer, EXECUTE);
    expect(denied).toMatchObject({ status: 200, isError: true, structured: { error: { category: "RATE_LIMITED", retrySafe: true } } });
    expect(stack.backend.requests).toHaveLength(0);
    // The refused 4 were not taken: exactly 3 more cheap requests fit, then 429.
    for (let i = 0; i < 3; i += 1) expect(await rawCall(stack, bearer, CHEAP)).toMatchObject({ status: 200, isError: false });
    const rpcBefore = stack.rpcCalls();
    expect((await rawCall(stack, bearer, CHEAP)).status).toBe(429);
    expect(stack.rpcCalls()).toBe(rpcBefore);
    expect(stack.backend.requests).toHaveLength(0);
  });

  it("callers with different verified identities have independent buckets", async () => {
    // 5 is the configuration minimum: the bucket must cover the costliest tool.
    const stack = await createStack({ rateLimitPerMinute: 5 });
    const a = await tokenFor(stack, CLIENT_SINERA, SCOPES.read, "user-a");
    const b = await tokenFor(stack, CLIENT_SINERA, SCOPES.read, "user-b");
    for (let i = 0; i < 5; i += 1) expect((await rawCall(stack, a, CHEAP)).status).toBe(200);
    expect((await rawCall(stack, a, CHEAP)).status).toBe(429);
    expect((await rawCall(stack, b, CHEAP)).status).toBe(200);
  });
});

afterAll(() => {
  expect(egressViolations(READ_METHODS)).toEqual([]);
});
