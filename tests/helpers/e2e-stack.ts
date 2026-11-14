/**
 * End-to-end composition: the REAL pieces wired exactly as src/main.ts wires
 * them (loadConfig -> buildApp), with only the network-facing collaborators
 * replaced through main.ts's CompositionOverrides:
 *  - JWKS: a local key set (jose) instead of the remote JWKS URL;
 *  - chain: the in-memory JSON-RPC fake (tests/helpers/chain-fake-rpc.ts)
 *    as the viem transport, with the test deployment pin;
 *  - sinera backend: the recording fake fetch (tests/helpers/backend-fake.ts)
 *    behind the real createHttpApplicationBackend; dashboard stays on the real
 *    createBlockedBackend because no backend is configured for it;
 *  - audit: the real JSON sink writing into an in-memory line list.
 * Driven with the official MCP client over Streamable HTTP, whose fetch is
 * bound to app.fetch. Every HTTP response body is recorded for leak checks.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createLocalJWKSet } from "jose";
import { loadConfig } from "../../src/config.ts";
import { buildApp } from "../../src/main.ts";
import type { AtpMcpApp } from "../../src/app.ts";
import { OPERATION_PATHS } from "../../src/adapters/app/contract.ts";
import { createFakeFetch, jsonResponse, hangUntilAborted, type FakeFetch, type RecordedRequest } from "./backend-fake.ts";
import { activeAtom, buyerSession, createFakeChain, id, TEST_DEPLOYMENT, type FakeChain } from "./chain-fake-rpc.ts";
import { CLIENT_DASHBOARD, CLIENT_SINERA, ISSUER, MAX_BODY, PUBLIC_HOST, RESOURCE_URL, makeKey, mint, type KeyMaterial } from "./auth-fixtures.ts";

export const BACKEND_ORIGIN = "https://backend.e2e.test";
export const SINERA_SERVICE_TOKEN = "svc-e2e-0123456789-ABCDEFGHIJKLMNOP-service-credential";
/** Appears only inside fake-backend bodies; must never reach a result, response or audit line. */
export const BACKEND_SECRET = "lease-SECRET-e2e-4f7a9c-never-surface";
/** Secret-bearing RPC URL from configuration; replaced by the fake transport, must never surface. */
export const RPC_URL_SECRET = "rpc-key-e2e-77e1d0";

export const OWNED_JOB = "job.owned-1";
export const UNOWNED_JOB = "job.someone-else-1";
export const SESSION_REF = "sess.owned-1";
export const FOREIGN_CHAIN_SESSION_REF = "sess.bsc-mainnet-1";
export const SESSION_ID = id(0x5e55);
export const ATOM_ID = id(0xa70);
export const ABSENT_ATOM_ID = id(0xdead);
export const TX_HASH = `0x${"7a".repeat(32)}`;
export const REQUEST_ID = "6f1c2a4e-8b7d-4c3e-9f10-1a2b3c4d5e6f";

export const CONTRACT_PATHS: readonly string[] = Object.values(OPERATION_PATHS);

export type ExecuteMode = "QUEUED" | "HANG";
export type ResultMode = "CONFIRMED_PRESENT" | "CONFIRMED_ABSENT" | "SMUGGLED_SECRET";

export interface BackendState {
  execute: ExecuteMode;
  result: ResultMode;
}

/** Every fake of the current test file (vitest isolates files), for suite-wide egress assertions. */
export const ALL_CHAINS: FakeChain[] = [];
export const ALL_BACKENDS: FakeFetch[] = [];

function job(jobRef: string, overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    jobRef,
    action: "PAY",
    kind: "SUBMITTED",
    upstreamCode: "SUBMITTED",
    atomId: null,
    transactionHash: null,
    observedAt: "2026-11-13T08:00:00Z",
    ...overrides,
  };
}

const notAccessible = () => jsonResponse(403, { error: { code: "REFERENCE_NOT_ACCESSIBLE", retryable: false } });

function backendHandler(state: BackendState): (request: RecordedRequest) => Promise<Response> | Response {
  return (request) => {
    const url = new URL(request.url);
    if (url.origin !== BACKEND_ORIGIN || request.headers["authorization"] !== `Bearer ${SINERA_SERVICE_TOKEN}`) {
      return jsonResponse(401, { error: { code: "SERVICE_UNAUTHENTICATED", retryable: false } });
    }
    const body: unknown = JSON.parse(request.body);
    const field = (name: string): unknown => (typeof body === "object" && body !== null ? Reflect.get(body, name) : undefined);
    switch (url.pathname) {
      case OPERATION_PATHS.resolveSession: {
        const ref = field("sessionRef");
        if (ref === SESSION_REF) return jsonResponse(200, { sessionRef: ref, chainId: 97, sessionId: SESSION_ID });
        if (ref === FOREIGN_CHAIN_SESSION_REF) return jsonResponse(200, { sessionRef: ref, chainId: 56, sessionId: SESSION_ID });
        return notAccessible();
      }
      case OPERATION_PATHS.getExecutionAttempt:
        return field("jobRef") === OWNED_JOB ? jsonResponse(200, job(OWNED_JOB, {})) : notAccessible();
      case OPERATION_PATHS.simulateAuthorizedAction:
        if (field("jobRef") !== OWNED_JOB) return notAccessible();
        return jsonResponse(200, {
          jobRef: OWNED_JOB,
          action: "PAY",
          wouldSucceed: true,
          checks: [{ name: "SESSION_ACTIVE", passed: true, code: "PASSED" }],
          observedAt: "2026-11-13T08:00:00Z",
        });
      case OPERATION_PATHS.requestAuthorizedExecution:
        if (field("jobRef") !== OWNED_JOB) return notAccessible();
        if (state.execute === "HANG") return hangUntilAborted(request);
        return jsonResponse(200, job(OWNED_JOB, { kind: "QUEUED", upstreamCode: "QUEUED" }));
      case OPERATION_PATHS.getExecutionResult: {
        if (field("jobRef") !== OWNED_JOB) return notAccessible();
        if (state.result === "SMUGGLED_SECRET") {
          return jsonResponse(200, { ...job(OWNED_JOB, {}), leaseToken: BACKEND_SECRET });
        }
        const atomId = state.result === "CONFIRMED_PRESENT" ? ATOM_ID : ABSENT_ATOM_ID;
        return jsonResponse(200, job(OWNED_JOB, { kind: "CONFIRMED", upstreamCode: "PAID", atomId, transactionHash: TX_HASH }));
      }
      default:
        return jsonResponse(500, { error: { code: "INTERNAL_ERROR", retryable: false }, detail: BACKEND_SECRET });
    }
  };
}

export interface StackOptions {
  readonly preflight?: boolean;
  readonly execution?: boolean;
  readonly rateLimitPerMinute?: number;
  readonly backendTimeoutMs?: number;
}

export interface Stack {
  readonly app: AtpMcpApp;
  readonly chain: FakeChain;
  readonly backend: FakeFetch;
  readonly backendState: BackendState;
  readonly auditLines: string[];
  /** Every HTTP response body the app produced in this stack (for leak checks). */
  readonly responseBodies: string[];
  readonly key: KeyMaterial;
  rpcCalls(): number;
}

export function e2eEnv(options: StackOptions = {}): Record<string, string> {
  const apps = (on: boolean | undefined) => (on === true ? "sinera" : "");
  return {
    ATP_MCP_RESOURCE_URL: RESOURCE_URL,
    ATP_MCP_AUTH_ISSUER: ISSUER,
    ATP_MCP_AUTH_JWKS_URL: "https://issuer.test.invalid/.well-known/jwks.json",
    ATP_MCP_AUTH_ALGORITHMS: "ES256",
    ATP_MCP_RPC_URL: `https://rpc.e2e.invalid/v1/${RPC_URL_SECRET}`,
    ATP_MCP_CLIENTS: JSON.stringify({ [CLIENT_SINERA]: { application: "sinera" }, [CLIENT_DASHBOARD]: { application: "dashboard" } }),
    ATP_MCP_SINERA_BACKEND_URL: BACKEND_ORIGIN,
    ATP_MCP_SINERA_BACKEND_TOKEN: SINERA_SERVICE_TOKEN,
    ATP_MCP_PREFLIGHT_ENABLED_APPS: apps(options.preflight),
    ATP_MCP_EXECUTION_ENABLED_APPS: apps(options.execution),
    ATP_MCP_RATE_LIMIT_PER_MINUTE: String(options.rateLimitPerMinute ?? 10_000),
    ATP_MCP_LOG_SUBJECT_SALT: "e2e-subject-salt-0123456789",
    ATP_MCP_MAX_BODY_BYTES: String(MAX_BODY),
  };
}

export async function createStack(options: StackOptions = {}): Promise<Stack> {
  const chain = createFakeChain();
  const session = buyerSession();
  chain.rootEpochs.set(session.root, session.epoch);
  chain.sessions.set(SESSION_ID, session);
  chain.atoms.set(ATOM_ID, activeAtom());
  ALL_CHAINS.push(chain);
  const backendState: BackendState = { execute: "QUEUED", result: "CONFIRMED_PRESENT" };
  const backend = createFakeFetch(backendHandler(backendState));
  ALL_BACKENDS.push(backend);
  const auditLines: string[] = [];
  const responseBodies: string[] = [];
  const key = await makeKey("e2e-k1");
  const config = loadConfig(e2eEnv(options));
  const app = buildApp(config, {
    write: (line) => void auditLines.push(line),
    backendFetch: backend.fetch,
    ...(options.backendTimeoutMs === undefined ? {} : { backendTimeoutMs: options.backendTimeoutMs }),
    chainTransport: chain.transport,
    chainDeployment: TEST_DEPLOYMENT,
    chainNow: () => chain.nowMs(),
    jwks: createLocalJWKSet({ keys: [key.publicJwk] }),
  });
  const recording: AtpMcpApp = {
    async fetch(request) {
      const response = await app.fetch(request);
      responseBodies.push(`${[...response.headers].map(([n, v]) => `${n}: ${v}`).join("\n")}\n\n${await response.clone().text()}`);
      return response;
    },
    close: () => app.close(),
  };
  return {
    app: recording,
    chain,
    backend,
    backendState,
    auditLines,
    responseBodies,
    key,
    rpcCalls: () => chain.log.length,
  };
}

export function tokenFor(stack: Stack, clientId: string, scope: string, subject = "user-e2e-1"): Promise<string> {
  return mint({ key: stack.key, claims: { client_id: clientId, scope, sub: subject } });
}

/** Official MCP client, Streamable HTTP, fetch bound to app.fetch. */
export async function connect(stack: Stack, token: string, mode: "modern" | "legacy" = "modern"): Promise<Client> {
  const client = new Client(
    { name: "atp-e2e-client", version: "0.0.0" },
    { versionNegotiation: { mode: mode === "modern" ? { pin: "2026-07-28" } : "legacy" } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE_URL), {
    fetch: (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set("host", PUBLIC_HOST);
      return stack.app.fetch(new Request(url, { ...init, headers }));
    },
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

export interface ToolOutcome {
  readonly isError: boolean;
  readonly structured: Record<string, unknown>;
  readonly raw: string;
}

export async function callTool(stack: Stack, token: string, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const client = await connect(stack, token);
  try {
    const result = await client.callTool({ name, arguments: args });
    const structured = result.structuredContent;
    if (typeof structured !== "object" || structured === null || Array.isArray(structured)) {
      throw new Error("tool result has no structuredContent");
    }
    return { isError: result.isError === true, structured: { ...structured }, raw: JSON.stringify(result) };
  } finally {
    await client.close();
  }
}

export function errorOf(outcome: ToolOutcome): Record<string, unknown> {
  const error = outcome.structured["error"];
  if (typeof error !== "object" || error === null) throw new Error("not an error result");
  return { ...error };
}

/** Secrets that must never appear in a response, a result or an audit line. */
export function secretsOf(tokens: readonly string[]): string[] {
  return [...tokens, SINERA_SERVICE_TOKEN, BACKEND_SECRET, RPC_URL_SECRET];
}

/** Returns a (truncated) label for every secret found; an empty list means no leak. */
export function findLeaks(haystacks: readonly string[], secrets: readonly string[]): string[] {
  const leaks: string[] = [];
  for (const text of haystacks) {
    for (const secret of secrets) if (text.includes(secret)) leaks.push(secret.slice(0, 12));
  }
  return leaks;
}

/**
 * Suite-wide egress invariant for the current test file: the fake RPC saw only
 * read methods and the fake backend saw only POSTs to the five contract paths
 * on the configured origin (never the signer's /attempts), with redirects off.
 */
export function egressViolations(readMethods: readonly string[]): string[] {
  const violations: string[] = [];
  for (const chain of ALL_CHAINS) {
    for (const method of chain.methods()) if (!readMethods.includes(method)) violations.push(`rpc:${method}`);
  }
  for (const backend of ALL_BACKENDS) {
    for (const request of backend.requests) {
      const url = new URL(request.url);
      if (url.origin !== BACKEND_ORIGIN) violations.push(`origin:${url.origin}`);
      if (!CONTRACT_PATHS.includes(url.pathname) || url.pathname.includes("/attempts")) violations.push(`path:${url.pathname}`);
      if (request.method !== "POST") violations.push(`method:${request.method}`);
      if (request.redirect !== "error") violations.push(`redirect:${String(request.redirect)}`);
    }
  }
  return violations;
}
