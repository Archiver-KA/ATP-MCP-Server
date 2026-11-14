/**
 * Composition of the HTTP surface: a stateless, web-standard
 * `fetch(Request) => Promise<Response>` application. All collaborators are
 * injected; nothing here reads the environment or holds module state.
 *
 * Every guard runs BEFORE the SDK sees the request, in this order:
 * Host -> Origin -> route/method -> Content-Type -> body size -> bearer
 * -> scope floor -> rate limit -> SDK dispatch.
 */
import { randomUUID } from "node:crypto";
import { createMcpHandler, isJsonContentType, type McpServer } from "@modelcontextprotocol/server";
import { AtpError, isAtpError } from "./core/errors.ts";
import { SCOPES, type AuthenticatedCaller } from "./core/types.ts";
import type { AuditEvent } from "./core/ports.ts";
import { TRANSPORT_REQUEST_COST, rateLimitKey } from "./core/rate-limit.ts";
import type { HttpConfig } from "./config.ts";
import { createAtpMcpServer, type ToolDeps, type ToolRequest } from "./tools/index.ts";
import {
  buildProtectedResourceMetadata,
  createCallerHandoff,
  extractBearer,
  protectedResourceMetadataPaths,
  resourceMetadataUrl,
  wwwAuthenticate,
  type ChallengeKind,
  type TokenVerifier,
} from "./auth/index.ts";
import {
  checkOrigin,
  finalizeResponse,
  forwardableRequest,
  hostAllowed,
  readBoundedBody,
  rejection,
} from "./transport/http.ts";

export type AtpServerFactory = (deps: ToolDeps, request: ToolRequest) => McpServer;

export type AppDeps = ToolDeps & {
  readonly config: HttpConfig;
  readonly tokenVerifier: TokenVerifier;
  /** Test seam only; production always uses the real tool catalog. */
  readonly serverFactory?: AtpServerFactory;
};

export interface AtpMcpApp {
  fetch(request: Request): Promise<Response>;
  close(): Promise<void>;
}

/** Fixed per-minute window of the injected limiter; advertised as Retry-After. */
const RETRY_AFTER_SECONDS = "60";
const HEALTH_PATH = "/healthz";
const KNOWN_SCOPES: readonly string[] = [SCOPES.read, SCOPES.preflight, SCOPES.execute];

interface Route {
  readonly kind: "mcp" | "metadata" | "health";
  readonly allow: readonly string[];
}

export function createAtpMcpApp(deps: AppDeps): AtpMcpApp {
  const { config, tokenVerifier, audit } = deps;
  const toolDeps: ToolDeps = {
    chain: deps.chain,
    backends: deps.backends,
    gates: deps.gates,
    rateLimiter: deps.rateLimiter,
    audit: deps.audit,
    serverInfo: deps.serverInfo,
  };
  const serverFactory = deps.serverFactory ?? createAtpMcpServer;
  const handoff = createCallerHandoff();
  const metadataUrl = resourceMetadataUrl(config.resource);
  const metadataBody = JSON.stringify(buildProtectedResourceMetadata(config.resource, config.issuer));
  const metadataPaths = protectedResourceMetadataPaths(config.resource);

  const handler = createMcpHandler(
    (ctx) => {
      // The caller is recovered only from the handle this app issued; an
      // AuthInfo from anywhere else yields no caller and the request fails.
      const context = handoff.fromAuthInfo(ctx.authInfo);
      if (context === undefined) throw new AtpError("UNAUTHENTICATED", "CALLER_CONTEXT_MISSING");
      return serverFactory(toolDeps, {
        caller: context.caller,
        correlationId: context.correlationId,
        signal: ctx.requestInfo?.signal,
      });
    },
    {
      // Modern-only: pre-2026 handshake clients get the SDK's
      // unsupported-protocol-version answer, never a weaker legacy path.
      legacy: "reject",
      responseMode: "json",
      maxRequestBodySize: config.maxBodyBytes,
    },
  );

  function emit(event: AuditEvent): void {
    try {
      audit.emit(event);
    } catch {
      // Telemetry failure must not change the security decision or leak.
    }
  }

  /** A limiter that throws denies (fail closed), like one that returns false. */
  function consumeRateLimit(key: string, cost: number): boolean {
    try {
      return deps.rateLimiter.tryConsume(key, cost) === true;
    } catch {
      return false;
    }
  }

  function route(pathname: string): Route | undefined {
    if (pathname === config.resource.path) return { kind: "mcp", allow: ["POST", "OPTIONS"] };
    if (metadataPaths.has(pathname)) return { kind: "metadata", allow: ["GET", "HEAD", "OPTIONS"] };
    if (pathname === HEALTH_PATH) return { kind: "health", allow: ["GET", "HEAD"] };
    return undefined;
  }

  function authChallenge(status: 401 | 403, challenge: ChallengeKind, reasonCode: string, correlationId: string): Response {
    return rejection(status, reasonCode, correlationId, { "www-authenticate": wwwAuthenticate(config.resource, challenge) });
  }

  async function authenticate(
    request: Request,
    correlationId: string,
  ): Promise<{ readonly ok: true; readonly caller: AuthenticatedCaller } | { readonly ok: false; readonly response: Response }> {
    const extracted = extractBearer(request);
    if (extracted.kind !== "present") {
      const reasonCode = extracted.kind === "absent" ? "TOKEN_MISSING" : extracted.reasonCode;
      emit({ event: "auth_denied", correlationId, decision: "DENY", errorCategory: "UNAUTHENTICATED", reasonCode });
      const challenge: ChallengeKind = extracted.kind === "absent" ? { kind: "missing" } : { kind: "invalid_token", reasonCode };
      return { ok: false, response: authChallenge(401, challenge, reasonCode, correlationId) };
    }
    let caller: AuthenticatedCaller;
    try {
      caller = await tokenVerifier.verify(extracted.token);
    } catch (error) {
      const failure = isAtpError(error) ? error : new AtpError("DEPENDENCY_UNAVAILABLE", "AUTH_VERIFIER_FAILED");
      emit({
        event: "auth_denied",
        correlationId,
        decision: "DENY",
        errorCategory: failure.category,
        reasonCode: failure.reasonCode,
      });
      if (failure.category === "UNAUTHENTICATED") {
        return { ok: false, response: authChallenge(401, { kind: "invalid_token", reasonCode: failure.reasonCode }, failure.reasonCode, correlationId) };
      }
      if (failure.category === "FORBIDDEN") {
        return { ok: false, response: authChallenge(403, { kind: "forbidden" }, failure.reasonCode, correlationId) };
      }
      // Verifier outage (e.g. JWKS unreachable): fail closed without a challenge,
      // so clients do not discard a possibly valid token.
      return { ok: false, response: rejection(503, "AUTH_UNAVAILABLE", correlationId, { "retry-after": "5" }) };
    }
    // Scope floor: a token carrying none of this resource's scopes cannot use
    // any tool. Per-tool scope checks still happen in the tool layer.
    if (!KNOWN_SCOPES.some((scope) => caller.scopes.has(scope))) {
      emit({
        event: "auth_denied",
        correlationId,
        decision: "DENY",
        clientId: caller.clientId,
        application: caller.application,
        subject: caller.subject,
        errorCategory: "FORBIDDEN",
        reasonCode: "SCOPE_INSUFFICIENT",
      });
      return {
        ok: false,
        response: authChallenge(403, { kind: "insufficient_scope", scope: SCOPES.read, reasonCode: "SCOPE_INSUFFICIENT" }, "SCOPE_INSUFFICIENT", correlationId),
      };
    }
    return { ok: true, caller };
  }

  async function serveMcp(request: Request, correlationId: string): Promise<Response> {
    const httpReject = (status: number, reasonCode: string, headers: Record<string, string> = {}) => {
      emit({ event: "http_rejected", correlationId, decision: "DENY", reasonCode });
      return rejection(status, reasonCode, correlationId, headers);
    };
    if (!isJsonContentType(request.headers.get("content-type"))) return httpReject(415, "CONTENT_TYPE_UNSUPPORTED");
    const body = await readBoundedBody(request, config.maxBodyBytes);
    if (!body.ok) return httpReject(body.status, body.reasonCode);

    const auth = await authenticate(request, correlationId);
    if (!auth.ok) return auth.response;
    const { caller } = auth;

    // Flat charge for every authenticated MCP request; the tool pipeline adds
    // only a tool's ADDITIONAL cost under the same key (src/core/rate-limit.ts).
    if (!consumeRateLimit(rateLimitKey(caller), TRANSPORT_REQUEST_COST)) {
      emit({
        event: "http_rejected",
        correlationId,
        decision: "DENY",
        clientId: caller.clientId,
        application: caller.application,
        subject: caller.subject,
        errorCategory: "RATE_LIMITED",
        reasonCode: "RATE_LIMITED",
      });
      return rejection(429, "RATE_LIMITED", correlationId, { "retry-after": RETRY_AFTER_SECONDS });
    }

    const authInfo = handoff.toAuthInfo({ caller, correlationId }, config.resource.url, metadataUrl);
    return handler.fetch(forwardableRequest(request, body.bytes), { authInfo });
  }

  interface Dispatched {
    readonly response: Response;
    readonly corsOrigin: string | undefined;
    readonly preflightAllow?: readonly string[];
  }

  async function dispatch(request: Request, correlationId: string): Promise<Dispatched> {
    const url = new URL(request.url);
    const reject = (status: number, reasonCode: string, headers: Record<string, string> = {}) => {
      emit({ event: "http_rejected", correlationId, decision: "DENY", reasonCode });
      return { response: rejection(status, reasonCode, correlationId, headers), corsOrigin: undefined };
    };
    // Health probes often arrive with an internal address as Host; the body
    // is constant, so DNS rebinding against it reveals nothing.
    if (url.pathname !== HEALTH_PATH && !hostAllowed(request, config.allowedHosts)) return reject(403, "HOST_NOT_ALLOWED");
    const origin = checkOrigin(request, config.allowedOrigins);
    if (!origin.ok) return reject(403, "ORIGIN_NOT_ALLOWED");
    const corsOrigin = origin.origin;

    const matched = route(url.pathname);
    if (matched === undefined) return reject(404, "NOT_FOUND");
    if (request.method === "OPTIONS" && matched.allow.includes("OPTIONS")) {
      // Preflight only for an allow-listed browser origin; no Origin means it is not a preflight.
      if (corsOrigin === undefined) return reject(405, "METHOD_NOT_ALLOWED", { allow: matched.allow.join(", ") });
      return { response: new Response(null, { status: 204 }), corsOrigin, preflightAllow: matched.allow };
    }
    if (!matched.allow.includes(request.method) || request.method === "OPTIONS") {
      return reject(405, "METHOD_NOT_ALLOWED", { allow: matched.allow.join(", ") });
    }
    const head = request.method === "HEAD";
    switch (matched.kind) {
      case "health":
        return {
          response: new Response(head ? null : '{"status":"ok"}', { status: 200, headers: { "content-type": "application/json" } }),
          corsOrigin,
        };
      case "metadata":
        return {
          response: new Response(head ? null : metadataBody, { status: 200, headers: { "content-type": "application/json" } }),
          corsOrigin,
        };
      case "mcp":
        return { response: await serveMcp(request, correlationId), corsOrigin };
    }
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const correlationId = randomUUID();
      try {
        const { response, corsOrigin, preflightAllow } = await dispatch(request, correlationId);
        return finalizeResponse(response, correlationId, corsOrigin, preflightAllow);
      } catch {
        // Never throw out of fetch and never return error detail or stacks.
        emit({ event: "http_rejected", correlationId, decision: "DENY", errorCategory: "DEPENDENCY_UNAVAILABLE", reasonCode: "INTERNAL_ERROR" });
        return finalizeResponse(rejection(500, "INTERNAL_ERROR", correlationId), correlationId, undefined);
      }
    },
    close: () => handler.close(),
  };
}
