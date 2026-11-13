/**
 * End to end over the real composition (src/main.ts buildApp): discovery and
 * the read tools. Every scenario asserts the structured result, the exact
 * downstream call counts, and that no secret reaches a response or audit line.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { READ_METHODS } from "../../src/adapters/chain/rpc.ts";
import { SCOPES } from "../../src/core/types.ts";
import { TOOL_NAMES } from "../../src/policy/index.ts";
import { canonicalJson } from "../../src/tools/published.ts";
import { CLIENT_DASHBOARD, CLIENT_SINERA, PUBLIC_HOST, RESOURCE_URL } from "../helpers/auth-fixtures.ts";
import { TEST_DEPLOYMENT, fixtureCode } from "../helpers/chain-fake-rpc.ts";
import {
  ABSENT_ATOM_ID,
  ALL_BACKENDS,
  ALL_CHAINS,
  ATOM_ID,
  FOREIGN_CHAIN_SESSION_REF,
  OWNED_JOB,
  SESSION_ID,
  SESSION_REF,
  UNOWNED_JOB,
  callTool,
  connect,
  BACKEND_ORIGIN,
  createStack,
  egressViolations,
  errorOf,
  findLeaks,
  secretsOf,
  tokenFor,
  type Stack,
} from "../helpers/e2e-stack.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const tokensSeen: string[] = [];

async function sineraRead(stack: Stack): Promise<string> {
  const token = await tokenFor(stack, CLIENT_SINERA, SCOPES.read);
  tokensSeen.push(token);
  return token;
}

function expectClean(stack: Stack): void {
  expect(findLeaks([...stack.auditLines, ...stack.responseBodies], secretsOf(tokensSeen))).toEqual([]);
}

const atomArgs = (atomId: string) => ({ chainId: TEST_DEPLOYMENT.chainId, atomCore: TEST_DEPLOYMENT.atomCore, atomId });

describe("e2e discovery", () => {
  it("401 without token → WWW-Authenticate resource_metadata → metadata document → tools/list returns exactly the committed catalog", async () => {
    const stack = await createStack();
    const unauthenticated = await stack.app.fetch(
      new Request(RESOURCE_URL, {
        method: "POST",
        headers: { host: PUBLIC_HOST, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    expect(unauthenticated.status).toBe(401);
    const challenge = unauthenticated.headers.get("www-authenticate") ?? "";
    const match = /resource_metadata="([^"]+)"/.exec(challenge);
    expect(match).not.toBeNull();
    const metadataUrl = new URL(match?.[1] ?? "");
    expect(metadataUrl.origin).toBe(new URL(RESOURCE_URL).origin);

    const metadata = await stack.app.fetch(new Request(metadataUrl, { headers: { host: PUBLIC_HOST } }));
    expect(metadata.status).toBe(200);
    const document: unknown = await metadata.json();
    expect(document).toMatchObject({ resource: RESOURCE_URL, authorization_servers: ["https://issuer.test.invalid"] });

    const token = await sineraRead(stack);
    const client = await connect(stack, token);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    expect(tools).toHaveLength(6);
    for (const tool of tools) {
      const input: unknown = JSON.parse(readFileSync(join(ROOT, "schemas/tools", `${tool.name}.input.json`), "utf8"));
      const output: unknown = JSON.parse(readFileSync(join(ROOT, "schemas/tools", `${tool.name}.output.json`), "utf8"));
      expect(canonicalJson(tool.inputSchema)).toBe(canonicalJson(input));
      expect(canonicalJson(tool.outputSchema)).toBe(canonicalJson(output));
    }
    expect(stack.rpcCalls()).toBe(0);
    expect(stack.backend.requests).toHaveLength(0);
    expectClean(stack);
  });
});

describe("e2e atp_get_atom", () => {
  it("FOUND with finalized, runtime-verified evidence", async () => {
    const stack = await createStack();
    const result = await callTool(stack, await sineraRead(stack), "atp_get_atom", atomArgs(ATOM_ID));
    expect(result.isError).toBe(false);
    expect(result.structured).toMatchObject({
      status: "FOUND",
      atom: { atomId: ATOM_ID, state: "ACTIVE", assetId: expect.stringMatching(/^0x[0-9a-f]{64}$/) },
      evidence: {
        source: "ATP_CHAIN_READ",
        chainId: 97,
        deploymentId: TEST_DEPLOYMENT.deploymentId,
        blockHash: stack.chain.block.hash,
        finality: "FINALIZED",
        runtimeVerified: true,
      },
    });
    expect(stack.rpcCalls()).toBeGreaterThan(0);
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.auditLines.some((line) => line.includes('"tool":"atp_get_atom"') && line.includes('"decision":"ALLOW"'))).toBe(true);
    expectClean(stack);
  });

  it("NOT_FOUND with evidence", async () => {
    const stack = await createStack();
    const result = await callTool(stack, await sineraRead(stack), "atp_get_atom", atomArgs(ABSENT_ATOM_ID));
    expect(result.structured).toMatchObject({ status: "NOT_FOUND", atomId: ABSENT_ATOM_ID, evidence: { finality: "FINALIZED" } });
    expect(stack.backend.requests).toHaveLength(0);
    expectClean(stack);
  });

  it("a wrong atomCore → UNSUPPORTED_DEPLOYMENT with zero RPC calls", async () => {
    const stack = await createStack();
    const result = await callTool(stack, await sineraRead(stack), "atp_get_atom", {
      ...atomArgs(ATOM_ID),
      atomCore: `0x${"ee".repeat(20)}`,
    });
    expect(result.isError).toBe(true);
    expect(errorOf(result)).toMatchObject({ category: "UNSUPPORTED_DEPLOYMENT", reasonCode: "ATOM_CORE_NOT_PINNED" });
    expect(stack.rpcCalls()).toBe(0);
    expect(stack.backend.requests).toHaveLength(0);
    expectClean(stack);
  });

  it("a runtime-bytecode hash mismatch → UNSUPPORTED_DEPLOYMENT", async () => {
    const stack = await createStack();
    stack.chain.code.set(TEST_DEPLOYMENT.atomCore, fixtureCode("DelegationManager"));
    const result = await callTool(stack, await sineraRead(stack), "atp_get_atom", atomArgs(ATOM_ID));
    expect(result.isError).toBe(true);
    expect(errorOf(result)).toMatchObject({ category: "UNSUPPORTED_DEPLOYMENT", retrySafe: false });
    expect(stack.chain.count("eth_call")).toBe(0);
    expect(stack.backend.requests).toHaveLength(0);
    expectClean(stack);
  });
});

describe("e2e atp_get_delegation_session", () => {
  it("resolves the sessionRef through the backend, then reads the session on chain", async () => {
    const stack = await createStack();
    const result = await callTool(stack, await sineraRead(stack), "atp_get_delegation_session", { sessionRef: SESSION_REF });
    expect(result.isError).toBe(false);
    expect(result.structured).toMatchObject({
      status: "FOUND",
      sessionRef: SESSION_REF,
      session: { sessionId: SESSION_ID, active: true, assetScope: `0x${"0".repeat(64)}` },
      evidence: { finality: "FINALIZED", runtimeVerified: true },
    });
    expect(stack.backend.requests.map((r) => new URL(r.url).pathname)).toEqual(["/atp-mcp/v1/sessions/resolve"]);
    expect(stack.rpcCalls()).toBeGreaterThan(0);
    expectClean(stack);
  });

  it("a binding on another chain → UNSUPPORTED_DEPLOYMENT with zero RPC calls", async () => {
    const stack = await createStack();
    const result = await callTool(stack, await sineraRead(stack), "atp_get_delegation_session", { sessionRef: FOREIGN_CHAIN_SESSION_REF });
    expect(errorOf(result)).toMatchObject({ category: "UNSUPPORTED_DEPLOYMENT", reasonCode: "SESSION_CHAIN_NOT_PINNED" });
    expect(stack.backend.requests).toHaveLength(1);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });

  it("a dashboard client → BLOCKED_INTEGRATION with zero fetches to the sinera backend and zero RPC calls", async () => {
    const stack = await createStack();
    const token = await tokenFor(stack, CLIENT_DASHBOARD, SCOPES.read);
    tokensSeen.push(token);
    const result = await callTool(stack, token, "atp_get_delegation_session", { sessionRef: SESSION_REF });
    expect(errorOf(result)).toMatchObject({ category: "BLOCKED_INTEGRATION" });
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });
});

describe("e2e atp_get_execution_attempt", () => {
  it("an owned job is observed from the application ledger", async () => {
    const stack = await createStack();
    const token = await sineraRead(stack);
    const result = await callTool(stack, token, "atp_get_execution_attempt", { jobRef: OWNED_JOB });
    expect(result.structured).toMatchObject({ status: "OBSERVED", source: "APPLICATION_LEDGER", job: { jobRef: OWNED_JOB, kind: "SUBMITTED" } });
    expect(stack.backend.requests).toHaveLength(1);
    const sent = stack.backend.requests[0];
    expect(sent?.url).toBe(`${BACKEND_ORIGIN}/atp-mcp/v1/jobs/attempt`);
    // The caller assertion is the verified token's identity; the bearer itself is never forwarded.
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({
      caller: { issuer: "https://issuer.test.invalid", subject: "user-e2e-1", clientId: CLIENT_SINERA },
      jobRef: OWNED_JOB,
    });
    expect(JSON.stringify(sent)).not.toContain(token);
    // The tool call's correlation id is what the backend sees as its request id.
    const correlation = stack.responseBodies.map((b) => /x-correlation-id: (\S+)/.exec(b)?.[1]).filter((v) => v !== undefined);
    expect(correlation).toContain(sent?.headers["x-atp-mcp-request-id"]);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });

  it("an unowned job → FORBIDDEN with the single indistinguishable reason code", async () => {
    const stack = await createStack();
    const result = await callTool(stack, await sineraRead(stack), "atp_get_execution_attempt", { jobRef: UNOWNED_JOB });
    expect(errorOf(result)).toMatchObject({ category: "FORBIDDEN", reasonCode: "REFERENCE_NOT_ACCESSIBLE", retrySafe: false });
    expect(stack.backend.requests).toHaveLength(1);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });
});

describe("e2e preflight", () => {
  it("gate off → BLOCKED_POLICY with zero fetches", async () => {
    const stack = await createStack({ preflight: false });
    const token = await tokenFor(stack, CLIENT_SINERA, `${SCOPES.read} ${SCOPES.preflight}`);
    tokensSeen.push(token);
    const result = await callTool(stack, token, "atp_simulate_authorized_action", { jobRef: OWNED_JOB });
    expect(errorOf(result)).toMatchObject({ category: "BLOCKED_POLICY", reasonCode: "PREFLIGHT_DISABLED" });
    expect(stack.backend.requests).toHaveLength(0);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });

  it("gate on → an observation that never authorizes", async () => {
    const stack = await createStack({ preflight: true });
    const token = await tokenFor(stack, CLIENT_SINERA, SCOPES.preflight);
    tokensSeen.push(token);
    const result = await callTool(stack, token, "atp_simulate_authorized_action", { jobRef: OWNED_JOB });
    expect(result.structured).toMatchObject({
      status: "OBSERVED",
      source: "APPLICATION_BACKEND_SIMULATION",
      authorizes: false,
      preflight: { jobRef: OWNED_JOB, wouldSucceed: true },
    });
    expect(stack.backend.requests.map((r) => new URL(r.url).pathname)).toEqual(["/atp-mcp/v1/jobs/simulate"]);
    expect(stack.rpcCalls()).toBe(0);
    expectClean(stack);
  });
});

afterAll(() => {
  expect(ALL_CHAINS.length).toBeGreaterThan(0);
  expect(ALL_BACKENDS.some((b) => b.requests.length > 0)).toBe(true);
  expect(egressViolations(READ_METHODS)).toEqual([]);
});
