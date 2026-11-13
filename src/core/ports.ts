import type {
  Application,
  AtomObservation,
  CallerAssertion,
  Hex32,
  JobObservation,
  PreflightObservation,
  SessionBinding,
  SessionObservation,
} from "./types.ts";

/**
 * Pinned deployment identity. A reader refuses to answer when the chain does
 * not match this pin (UNSUPPORTED_DEPLOYMENT).
 */
export interface DeploymentPin {
  readonly deploymentId: string;
  readonly protocolVersion: string;
  readonly chainId: number;
  readonly configId: Hex32;
  readonly atomCore: `0x${string}`;
  readonly delegationManager: `0x${string}`;
}

/**
 * Canonical, read-only chain access. Implementations MUST:
 *  - read at the RPC "finalized" block, pinned by block hash;
 *  - verify chain id and runtime bytecode hashes against the deployment pin;
 *  - validate every decoded value (unknown enum ordinal => fail closed);
 *  - throw AtpError only (UNSUPPORTED_DEPLOYMENT, STALE_STATE, DEPENDENCY_UNAVAILABLE);
 *  - expose no write, signing, arbitrary-call or arbitrary-URL capability.
 */
export interface ChainReader {
  readonly deployment: DeploymentPin;
  getAtom(atomId: Hex32, signal?: AbortSignal): Promise<AtomObservation>;
  getSession(sessionId: Hex32, signal?: AbortSignal): Promise<SessionObservation>;
}

/**
 * Owning-application backend contract ("ATP MCP Application Adapter API").
 *
 * One instance per application, each with its own origin and credential.
 * The backend, not MCP, resolves the caller to an account/tenant, decides
 * ownership of jobRef/sessionRef, owns idempotency, claims, leases and the
 * signer hand-off. Implementations MUST:
 *  - never forward the inbound MCP bearer token;
 *  - call only the operator-configured origin (no redirects, no caller URLs);
 *  - strictly validate every response and drop unknown fields;
 *  - throw AtpError only. An unowned or nonexistent reference is FORBIDDEN
 *    with one indistinguishable reason code;
 *  - map timeouts/unknown outcomes of requestExecution to
 *    RECONCILIATION_REQUIRED (never "no effect").
 */
export interface ApplicationBackend {
  readonly application: Application;
  /** False when no reviewed backend contract is configured; every method then throws BLOCKED_INTEGRATION. */
  readonly available: boolean;
  resolveSession(caller: CallerAssertion, sessionRef: string, options?: BackendCallOptions): Promise<SessionBinding>;
  getExecutionAttempt(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<JobObservation>;
  simulateAuthorizedAction(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<PreflightObservation>;
  requestAuthorizedExecution(
    caller: CallerAssertion,
    request: { readonly jobRef: string; readonly requestId: string },
    options?: BackendCallOptions,
  ): Promise<JobObservation>;
  getExecutionResult(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<JobObservation>;
}

/**
 * Per-call options of an ApplicationBackend method. Neither field carries
 * authority: `signal` bounds the work, `correlationId` is the server-generated
 * id of the MCP tool call (src/core/references.ts CORRELATION_ID_PATTERN) so
 * both sides' logs can be joined. An implementation that sends it on the wire
 * MUST re-validate it and fall back to a fresh id when it does not match.
 */
export interface BackendCallOptions {
  readonly signal?: AbortSignal;
  readonly correlationId?: string;
}

export type ApplicationBackends = Readonly<Record<Application, ApplicationBackend>>;

/** Operator-owned switches. Default deny. Read on every call, never cached in a decision. */
export interface FeatureGates {
  preflightEnabled(application: Application): boolean;
  executionEnabled(application: Application): boolean;
}

/** Bounded-work guard. Not an authority and not an idempotency mechanism. */
export interface RateLimiter {
  /** Returns false when the caller must be rejected with RATE_LIMITED. */
  tryConsume(key: string, cost: number): boolean;
}

/** Allow-listed audit fields only. Never tokens, prompts, leases, signatures or raw upstream bodies. */
export interface AuditEvent {
  readonly event: "tool_call" | "auth_denied" | "http_rejected" | "startup";
  readonly correlationId: string;
  readonly tool?: string;
  readonly application?: string;
  readonly clientId?: string;
  /** Hashed by the sink before emission. */
  readonly subject?: string;
  readonly decision?: "ALLOW" | "DENY";
  readonly outcome?: string;
  readonly errorCategory?: string;
  readonly reasonCode?: string;
  readonly jobRef?: string;
  readonly chainId?: number;
  readonly blockNumber?: string;
  readonly elapsedMs?: number;
  readonly internalDetail?: string;
}

export interface AuditSink {
  emit(event: AuditEvent): void;
}
