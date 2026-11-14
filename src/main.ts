/**
 * Node entry point: the only place that touches process state (env, signals,
 * sockets). Importing this module has no side effects; `main()` runs only when
 * this file is the process entry (`node dist/main.js`).
 *
 * The app itself is web-standard (`fetch(Request) => Response`), so a
 * fetch-native entry (e.g. a Worker) could wrap `createAtpMcpApp` instead of
 * this file; that hosting option is not configured here.
 */
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { toNodeHandler, type NodeIncomingMessageLike } from "@modelcontextprotocol/node";
import type { JWTVerifyGetKey } from "jose";
import type { Transport } from "viem";
import { APPLICATIONS, type Application } from "./core/types.ts";
import type { ApplicationBackend, ApplicationBackends } from "./core/ports.ts";
import { describeConfig, loadConfig, type AppConfig } from "./config.ts";
import { createAtpMcpApp, type AtpMcpApp } from "./app.ts";
import { createJwtTokenVerifier } from "./auth/index.ts";
import { createViemChainReader, type ChainDeployment } from "./adapters/chain/index.ts";
import { createBlockedBackend, createHttpApplicationBackend } from "./adapters/app/index.ts";
import { createJsonAuditSink } from "./telemetry/index.ts";
import { createStaticFeatureGates, createTokenBucketRateLimiter } from "./runtime/index.ts";
import { SERVER_INFO } from "./version.ts";

/** Upper bound of distinct rate-limit keys held in memory (bounded state under key-spray). */
const RATE_LIMIT_MAX_KEYS = 50_000;

/**
 * Test-only seams for the composition below. Production (`main()`) passes none
 * of them; each replaces exactly one network-facing collaborator and nothing
 * else (no policy, gate, limiter or schema is replaceable here).
 */
export interface CompositionOverrides {
  /** Audit line writer (default: stdout). */
  readonly write?: (line: string) => void;
  /** fetch used by every HTTP application backend (default: globalThis.fetch). */
  readonly backendFetch?: typeof globalThis.fetch;
  /** Whole-exchange deadline of every HTTP application backend (default: the adapter's 10 s). */
  readonly backendTimeoutMs?: number;
  /** viem transport replacing the configured RPC URL. */
  readonly chainTransport?: Transport;
  /** Deployment pin for the chain reader (default: the reviewed PINNED_DEPLOYMENT). */
  readonly chainDeployment?: ChainDeployment;
  /** Clock of the chain reader's finalized-block freshness check. */
  readonly chainNow?: () => number;
  /** Key resolver replacing the configured remote JWKS URL. */
  readonly jwks?: JWTVerifyGetKey;
  /** Clock of the token verifier. */
  readonly authNow?: () => Date;
}

/**
 * An HTTP backend is constructed only when BOTH its origin and its service
 * credential are configured (src/config.ts refuses one without the other and
 * refuses gates for an application without a backend); otherwise the
 * application gets a backend that answers BLOCKED_INTEGRATION.
 */
export function buildBackends(
  config: AppConfig,
  overrides: Pick<CompositionOverrides, "backendFetch" | "backendTimeoutMs"> = {},
): ApplicationBackends {
  const build = (application: Application): ApplicationBackend => {
    const entry = config.backends[application];
    if (entry === null || entry.serviceToken.length === 0) return createBlockedBackend(application);
    return createHttpApplicationBackend({
      application,
      baseUrl: entry.baseUrl.href,
      serviceToken: entry.serviceToken,
      ...(overrides.backendFetch === undefined ? {} : { fetch: overrides.backendFetch }),
      ...(overrides.backendTimeoutMs === undefined ? {} : { timeoutMs: overrides.backendTimeoutMs }),
    });
  };
  return { sinera: build("sinera"), dashboard: build("dashboard") };
}

export function buildApp(config: AppConfig, overrides: CompositionOverrides = {}): AtpMcpApp {
  const audit = createJsonAuditSink({
    subjectSalt: config.logSubjectSalt,
    ...(overrides.write === undefined ? {} : { write: overrides.write }),
  });
  return createAtpMcpApp({
    config: config.http,
    tokenVerifier: createJwtTokenVerifier({
      issuer: config.auth.issuer,
      audience: config.auth.audience,
      ...(overrides.jwks === undefined ? { jwksUrl: config.auth.jwksUrl } : { jwks: overrides.jwks }),
      algorithms: config.auth.algorithms,
      clients: config.auth.clients,
      clockToleranceSec: config.auth.clockToleranceSec,
      ...(overrides.authNow === undefined ? {} : { now: overrides.authNow }),
    }),
    chain: createViemChainReader({
      ...(overrides.chainTransport === undefined ? { rpcUrl: config.rpcUrl.href } : { transport: overrides.chainTransport }),
      ...(overrides.chainDeployment === undefined ? {} : { deployment: overrides.chainDeployment }),
      ...(overrides.chainNow === undefined ? {} : { now: overrides.chainNow }),
    }),
    backends: buildBackends(config, overrides),
    gates: createStaticFeatureGates({
      preflightEnabledApps: APPLICATIONS.filter((app) => config.preflightEnabledApps.has(app)),
      executionEnabledApps: APPLICATIONS.filter((app) => config.executionEnabledApps.has(app)),
    }),
    rateLimiter: createTokenBucketRateLimiter({
      capacity: config.rateLimitPerMinute,
      refillPerMinute: config.rateLimitPerMinute,
      maxKeys: RATE_LIMIT_MAX_KEYS,
    }),
    audit,
    serverInfo: { ...SERVER_INFO },
  });
}

/**
 * Structural view of the Node request for the SDK adapter. Deliberately omits
 * `auth`: nothing upstream of the app may inject pre-validated auth info.
 *
 * Body size: the SDK adapter buffers the whole body before `app.fetch` runs
 * and answers an over-limit body with its OWN 413 (no hardening headers, no
 * audit line). To keep the app's guard the only one that ever answers, the
 * adapter's limit is set one byte above ours and this view yields at most
 * `maxBodyBytes + 1` bytes; an oversized declared Content-Length is withheld
 * from the adapter (the app re-counts actual bytes and never trusts it). The
 * app therefore always sees "more than the limit" and answers with its
 * hardened, audited 413 BODY_TOO_LARGE. At most limit+1 bytes are buffered.
 */
export function nodeRequestLike(req: IncomingMessage, maxBodyBytes: number): NodeIncomingMessageLike {
  const headers = { ...req.headers };
  const declared = headers["content-length"];
  if (typeof declared === "string" && /^\d{1,15}$/.test(declared) && Number(declared) > maxBodyBytes) {
    delete headers["content-length"];
  }
  const ceiling = maxBodyBytes + 1;
  async function* capped(): AsyncGenerator<Uint8Array> {
    let received = 0;
    for await (const chunk of req) {
      const bytes: Uint8Array = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
      const room = ceiling - received;
      if (bytes.byteLength >= room) {
        yield bytes.subarray(0, room);
        return;
      }
      received += bytes.byteLength;
      yield bytes;
    }
  }
  return {
    ...(req.method === undefined ? {} : { method: req.method }),
    ...(req.url === undefined ? {} : { url: req.url }),
    headers,
    [Symbol.asyncIterator]: capped,
  };
}

/** The `node:http` request listener serving `app` (exported for the Node-entry tests). */
export function createNodeListener(app: AtpMcpApp, maxBodyBytes: number): RequestListener {
  const handler = toNodeHandler(app, { maxRequestBodySize: maxBodyBytes + 1 });
  return (req, res) => {
    handler(nodeRequestLike(req, maxBodyBytes), res).catch(() => {
      if (!res.headersSent) res.writeHead(500, { "cache-control": "no-store" });
      res.end();
    });
  };
}

/**
 * The `node:http` server main() listens with (exported so the Node-entry tests
 * exercise exactly these options, not a look-alike). Not yet listening.
 */
export function createNodeServer(app: AtpMcpApp, config: Pick<AppConfig, "http">): Server {
  const server = createServer(
    {
      // Without this Node silently DROPS duplicate Authorization/Host headers
      // (keeps the first); joined, the app sees and rejects the duplicate.
      joinDuplicateHeaders: true,
      headersTimeout: 10_000,
      requestTimeout: 30_000,
      keepAliveTimeout: 5_000,
      maxHeaderSize: 16_384,
    },
    createNodeListener(app, config.http.maxBodyBytes),
  );
  server.maxRequestsPerSocket = 1_000;
  return server;
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<Server> {
  const config = loadConfig(env);
  const app = buildApp(config);
  process.stdout.write(`${JSON.stringify({ event: "startup_config", config: describeConfig(config) })}\n`);

  const server = createNodeServer(app, config);

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => {
      void app.close().finally(() => process.exit(0));
    });
    server.closeIdleConnections();
    // Hard stop if in-flight requests do not drain.
    setTimeout(() => process.exit(1), 15_000).unref();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.listenPort, config.listenHost, () => {
      server.off("error", reject);
      resolve();
    });
  });
  process.stdout.write(`${JSON.stringify({ event: "listening", listen: `${config.listenHost}:${config.listenPort}` })}\n`);
  return server;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    // ConfigError messages name the variable and never contain its value.
    const message = error instanceof Error && error.name === "ConfigError" ? error.message : "startup failed";
    process.stderr.write(`${JSON.stringify({ event: "startup_failed", message })}\n`);
    process.exit(1);
  });
}
