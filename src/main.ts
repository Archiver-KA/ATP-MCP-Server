/**
 * Node entry point: the only place that touches process state (env, signals,
 * sockets). Importing this module has no side effects; `main()` runs only when
 * this file is the process entry (`node dist/main.js`).
 *
 * The app itself is web-standard (`fetch(Request) => Response`), so a
 * fetch-native entry (e.g. a Worker) could wrap `createAtpMcpApp` instead of
 * this file; that hosting option is not configured here.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { toNodeHandler, type NodeIncomingMessageLike } from "@modelcontextprotocol/node";
import { APPLICATIONS, type Application } from "./core/types.ts";
import type { ApplicationBackend, ApplicationBackends } from "./core/ports.ts";
import { describeConfig, loadConfig, type AppConfig } from "./config.ts";
import { createAtpMcpApp, type AtpMcpApp } from "./app.ts";
import { createJwtTokenVerifier } from "./auth/index.ts";
import { createViemChainReader } from "./adapters/chain/index.ts";
import { createBlockedBackend, createHttpApplicationBackend } from "./adapters/app/index.ts";
import { createJsonAuditSink } from "./telemetry/index.ts";
import { createStaticFeatureGates, createTokenBucketRateLimiter } from "./runtime/index.ts";

/** Keep in step with package.json; reported only in MCP serverInfo, never on /healthz. */
export const SERVER_VERSION = "0.1.0";
const SERVER_NAME = "atp-mcp-server";

/** Upper bound of distinct rate-limit keys held in memory (bounded state under key-spray). */
const RATE_LIMIT_MAX_KEYS = 50_000;

export function buildBackends(config: AppConfig): ApplicationBackends {
  const build = (application: Application): ApplicationBackend => {
    const entry = config.backends[application];
    // No reviewed backend configured -> a backend that answers BLOCKED_INTEGRATION.
    return entry === null
      ? createBlockedBackend(application)
      : createHttpApplicationBackend({ application, baseUrl: entry.baseUrl.href, serviceToken: entry.serviceToken });
  };
  return { sinera: build("sinera"), dashboard: build("dashboard") };
}

export function buildApp(config: AppConfig, write?: (line: string) => void): AtpMcpApp {
  const audit = createJsonAuditSink({ subjectSalt: config.logSubjectSalt, ...(write === undefined ? {} : { write }) });
  return createAtpMcpApp({
    config: config.http,
    tokenVerifier: createJwtTokenVerifier({
      issuer: config.auth.issuer,
      audience: config.auth.audience,
      jwksUrl: config.auth.jwksUrl,
      algorithms: config.auth.algorithms,
      clients: config.auth.clients,
      clockToleranceSec: config.auth.clockToleranceSec,
    }),
    chain: createViemChainReader({ rpcUrl: config.rpcUrl.href }),
    backends: buildBackends(config),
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
    serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
  });
}

/**
 * Structural view of the Node request for the SDK adapter. Deliberately omits
 * `auth`: nothing upstream of the app may inject pre-validated auth info.
 */
function nodeRequestLike(req: IncomingMessage): NodeIncomingMessageLike {
  return {
    ...(req.method === undefined ? {} : { method: req.method }),
    ...(req.url === undefined ? {} : { url: req.url }),
    headers: req.headers,
    [Symbol.asyncIterator]: () => req[Symbol.asyncIterator](),
  };
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<Server> {
  const config = loadConfig(env);
  const app = buildApp(config);
  process.stdout.write(`${JSON.stringify({ event: "startup_config", config: describeConfig(config) })}\n`);

  const handler = toNodeHandler(app, {
    // The adapter buffers the body before our fetch runs; keep its bound equal
    // to ours so it never holds more than the configured limit in memory.
    maxRequestBodySize: config.http.maxBodyBytes,
  });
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
    (req, res) => {
      handler(nodeRequestLike(req), res).catch(() => {
        if (!res.headersSent) res.writeHead(500, { "cache-control": "no-store" });
        res.end();
      });
    },
  );
  server.maxRequestsPerSocket = 1_000;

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
