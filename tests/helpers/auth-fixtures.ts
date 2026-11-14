/**
 * Test-only OAuth fixtures: locally generated keys, a local JWKS resolver,
 * token minting and in-memory fakes with call counters. No network, no real
 * credentials; every key is generated per test run.
 */
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK, type JWTPayload } from "jose";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { ApplicationBackend, ApplicationBackends, AuditEvent, AuditSink, ChainReader, FeatureGates, RateLimiter } from "../../src/core/ports.ts";
import { AtpError } from "../../src/core/errors.ts";
import type { Application, AuthenticatedCaller } from "../../src/core/types.ts";
import type { HttpConfig } from "../../src/config.ts";
import { createJwtTokenVerifier, type TokenVerifier } from "../../src/auth/index.ts";
import { createAtpMcpApp, type AtpMcpApp, type AtpServerFactory } from "../../src/app.ts";

export const RESOURCE_URL = "https://mcp.test.invalid/mcp";
export const ISSUER = "https://issuer.test.invalid";
export const PUBLIC_HOST = "mcp.test.invalid";
export const ALLOWED_ORIGIN = "https://app.test.invalid";
export const CLIENT_SINERA = "client-sinera";
export const CLIENT_DASHBOARD = "client-dashboard";
export const MAX_BODY = 4096;

export interface KeyMaterial {
  readonly privateKey: CryptoKey;
  readonly publicJwk: JWK;
  readonly kid: string;
}

export async function makeKey(kid: string): Promise<KeyMaterial> {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" };
  return { privateKey, publicJwk, kid };
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export interface MintOptions {
  readonly key: KeyMaterial;
  readonly claims?: JWTPayload;
  /** Claim names to delete from the default claim set. */
  readonly omit?: readonly string[];
  /** `null` omits the typ header entirely. */
  readonly typ?: string | null;
}

export async function mint(options: MintOptions): Promise<string> {
  const base: JWTPayload = {
    iss: ISSUER,
    aud: RESOURCE_URL,
    sub: "user-123",
    client_id: CLIENT_SINERA,
    scope: "atp:read",
    iat: nowSec() - 10,
    exp: nowSec() + 300,
    jti: crypto.randomUUID(),
  };
  const claims: JWTPayload = { ...base, ...options.claims };
  for (const name of options.omit ?? []) delete claims[name];
  return new SignJWT(claims)
    .setProtectedHeader(
      options.typ === null ? { alg: "ES256", kid: options.key.kid } : { alg: "ES256", kid: options.key.kid, typ: options.typ ?? "at+jwt" },
    )
    .sign(options.key.privateKey);
}

/** Unsigned token: alg "none" with an empty signature segment. */
export function unsignedToken(claims: JWTPayload): string {
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${enc({ alg: "none", typ: "at+jwt" })}.${enc(claims)}.`;
}

export function httpConfig(overrides: Partial<HttpConfig> = {}): HttpConfig {
  return {
    resource: { url: RESOURCE_URL, path: "/mcp", origin: "https://mcp.test.invalid" },
    issuer: ISSUER,
    allowedHosts: [PUBLIC_HOST],
    allowedOrigins: [ALLOWED_ORIGIN],
    maxBodyBytes: MAX_BODY,
    ...overrides,
  };
}

export function verifierFor(key: KeyMaterial, clients?: ReadonlyMap<string, { application: Application }>): TokenVerifier {
  return createJwtTokenVerifier({
    issuer: ISSUER,
    audience: RESOURCE_URL,
    jwks: createLocalJWKSet({ keys: [key.publicJwk] }),
    algorithms: ["ES256", "RS256", "EdDSA"],
    clients:
      clients ??
      new Map([
        [CLIENT_SINERA, { application: "sinera" }],
        [CLIENT_DASHBOARD, { application: "dashboard" }],
      ]),
    clockToleranceSec: 30,
  });
}

// ------------------------------------------------------------ fakes

export interface Counters {
  chain: number;
  backend: number;
  serverFactory: number;
  toolCalls: number;
}

export interface Harness {
  readonly app: AtpMcpApp;
  readonly counters: Counters;
  readonly audit: AuditEvent[];
  readonly limiterKeys: string[];
  readonly callers: AuthenticatedCaller[];
  readonly correlationIds: string[];
}

export interface HarnessOptions {
  readonly verifier: TokenVerifier;
  readonly config?: HttpConfig;
  readonly allowRequests?: number;
  /** Use the real tool catalog instead of the stub server factory. */
  readonly realServer?: boolean;
  /** Replaces the counting limiter (e.g. to simulate an internal failure). */
  readonly rateLimiter?: RateLimiter;
}

function countingChain(counters: Counters): ChainReader {
  const fail = (): never => {
    counters.chain += 1;
    throw new AtpError("DEPENDENCY_UNAVAILABLE", "FAKE_CHAIN");
  };
  return {
    deployment: {
      deploymentId: "test-deployment",
      protocolVersion: "0.0.0",
      chainId: 0,
      configId: `0x${"00".repeat(32)}`,
      atomCore: `0x${"00".repeat(20)}`,
      delegationManager: `0x${"00".repeat(20)}`,
    },
    getAtom: async () => fail(),
    getSession: async () => fail(),
  };
}

function countingBackend(application: Application, counters: Counters): ApplicationBackend {
  const fail = (): never => {
    counters.backend += 1;
    throw new AtpError("BLOCKED_INTEGRATION", "FAKE_BACKEND");
  };
  return {
    application,
    available: false,
    resolveSession: async () => fail(),
    getExecutionAttempt: async () => fail(),
    simulateAuthorizedAction: async () => fail(),
    requestAuthorizedExecution: async () => fail(),
    getExecutionResult: async () => fail(),
  };
}

export function createHarness(options: HarnessOptions): Harness {
  const counters: Counters = { chain: 0, backend: 0, serverFactory: 0, toolCalls: 0 };
  const audit: AuditEvent[] = [];
  const limiterKeys: string[] = [];
  const callers: AuthenticatedCaller[] = [];
  const correlationIds: string[] = [];
  let remaining = options.allowRequests ?? Number.POSITIVE_INFINITY;
  const rateLimiter: RateLimiter = {
    tryConsume(key) {
      limiterKeys.push(key);
      if (remaining <= 0) return false;
      remaining -= 1;
      return true;
    },
  };
  const limiter = options.rateLimiter ?? rateLimiter;
  const sink: AuditSink = { emit: (event) => void audit.push(event) };
  const gates: FeatureGates = { preflightEnabled: () => false, executionEnabled: () => false };
  const backends: ApplicationBackends = { sinera: countingBackend("sinera", counters), dashboard: countingBackend("dashboard", counters) };
  const stubFactory: AtpServerFactory = (deps, request) => {
    counters.serverFactory += 1;
    callers.push(request.caller);
    correlationIds.push(request.correlationId);
    const server = new McpServer(deps.serverInfo);
    server.registerTool("whoami_stub", { description: "Test stub: reports the verified application." }, async () => {
      counters.toolCalls += 1;
      return { content: [{ type: "text", text: request.caller.application }] };
    });
    return server;
  };
  const app = createAtpMcpApp({
    chain: countingChain(counters),
    backends,
    gates,
    rateLimiter: limiter,
    audit: sink,
    serverInfo: { name: "atp-mcp-server-test", version: "0.0.0-test" },
    config: options.config ?? httpConfig(),
    tokenVerifier: options.verifier,
    ...(options.realServer === true ? {} : { serverFactory: stubFactory }),
  });
  return { app, counters, audit, limiterKeys, callers, correlationIds };
}

/** An MCP 2026-07-28 client whose HTTP goes straight into `app.fetch`. */
export async function connectClient(app: AtpMcpApp, token: string | undefined, mode: "modern" | "legacy" = "modern"): Promise<Client> {
  const client = new Client(
    { name: "atp-test-client", version: "0.0.0" },
    { versionNegotiation: { mode: mode === "modern" ? { pin: "2026-07-28" } : "legacy" } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE_URL), {
    fetch: (url, init) => app.fetch(new Request(url, { ...init, headers: withHost(init?.headers) })),
    ...(token === undefined ? {} : { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  });
  await client.connect(transport);
  return client;
}

function withHost(headers: RequestInit["headers"]): Headers {
  const result = new Headers(headers);
  result.set("host", PUBLIC_HOST);
  return result;
}

/** A raw modern-envelope JSON-RPC request (shape taken from the SDK client's own wire output). */
export function modernBody(method: string, params: Record<string, unknown> = {}, id: number | string = 1): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { name: "raw", version: "0" },
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  });
}

export function mcpRequest(init: { token?: string; headers?: Record<string, string>; body?: RequestInit["body"]; method?: string; url?: string } = {}): Request {
  const headers = new Headers({
    host: PUBLIC_HOST,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/list",
  });
  if (init.token !== undefined) headers.set("authorization", `Bearer ${init.token}`);
  for (const [name, value] of Object.entries(init.headers ?? {})) headers.set(name, value);
  const method = init.method ?? "POST";
  return new Request(init.url ?? RESOURCE_URL, {
    method,
    headers,
    ...(method === "GET" || method === "HEAD" ? {} : { body: init.body ?? modernBody("tools/list") }),
  });
}

const errorBodySchema = z.object({
  error: z.looseObject({ code: z.number(), message: z.string(), data: z.optional(z.record(z.string(), z.unknown())) }),
});

/** Parse a JSON-RPC error body (transport rejection or SDK error). */
export async function readError(response: Response): Promise<z.infer<typeof errorBodySchema>["error"]> {
  return errorBodySchema.parse(await response.json()).error;
}

const toolsListSchema = z.object({ result: z.object({ tools: z.array(z.looseObject({ name: z.string() })) }) });

export async function readToolNames(response: Response): Promise<string[]> {
  return toolsListSchema.parse(await response.json()).result.tools.map((tool) => tool.name);
}
