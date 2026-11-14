import type { ApplicationBackends, AuditSink, ChainReader, FeatureGates, RateLimiter } from "../core/ports.ts";
import type { AuthenticatedCaller } from "../core/types.ts";

/** Collaborators injected per server instance. Tools depend on these ports only, never on a concrete adapter. */
export interface ToolDeps {
  chain: ChainReader;
  backends: ApplicationBackends;
  gates: FeatureGates;
  rateLimiter: RateLimiter;
  audit: AuditSink;
  serverInfo: { name: string; version: string };
}

/** Per-HTTP-request context, built by the transport/auth layer from a verified token. */
export interface ToolRequest {
  caller: AuthenticatedCaller;
  correlationId: string;
  signal: AbortSignal | undefined;
}
