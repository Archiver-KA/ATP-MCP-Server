/**
 * Consumer-side encoding of "ATP MCP Application Adapter API v1"
 * (schemas/application-adapter-api-v1.openapi.json, status DESIGN_PROPOSAL).
 *
 * No application implements this contract today. Nothing here authorizes an
 * action: the schemas only decide whether a backend answer is well-formed.
 */
import { z } from "zod";
import { JOB_ACTIONS, JOB_OBSERVATION_KINDS } from "../../core/types.ts";
import { REFERENCE_NOT_ACCESSIBLE, type ErrorCategory } from "../../core/errors.ts";
import type { Hex32, JobObservation, PreflightObservation, SessionBinding } from "../../core/types.ts";
import {
  HEX32_PATTERN,
  JOB_REF_PATTERN,
  PREFLIGHT_CHECK_NAME_PATTERN,
  RFC3339_PATTERN,
  SESSION_REF_PATTERN,
  UPSTREAM_CODE_PATTERN,
} from "./patterns.ts";

export const API_PREFIX = "/atp-mcp/v1";

/** Fixed operation paths. The only URLs this adapter can ever request. */
export const OPERATION_PATHS = {
  resolveSession: `${API_PREFIX}/sessions/resolve`,
  getExecutionAttempt: `${API_PREFIX}/jobs/attempt`,
  simulateAuthorizedAction: `${API_PREFIX}/jobs/simulate`,
  requestAuthorizedExecution: `${API_PREFIX}/jobs/execute`,
  getExecutionResult: `${API_PREFIX}/jobs/result`,
} as const;
export type Operation = keyof typeof OPERATION_PATHS;

export const CORRELATION_HEADER = "x-atp-mcp-request-id";

// ------------------------------------------------------------------ values

const hex32 = z.custom<Hex32>((v) => typeof v === "string" && HEX32_PATTERN.test(v));

const rfc3339 = z
  .string()
  .max(40)
  .regex(RFC3339_PATTERN)
  .refine((v) => Number.isFinite(Date.parse(v)));

const upstreamCode = z.string().regex(UPSTREAM_CODE_PATTERN);

// -------------------------------------------------------------- responses

export const SessionBindingSchema = z.strictObject({
  sessionRef: z.string().regex(SESSION_REF_PATTERN),
  chainId: z.int().min(1).max(4_294_967_295),
  sessionId: hex32,
});

export const JobObservationSchema = z
  .strictObject({
    jobRef: z.string().regex(JOB_REF_PATTERN),
    action: z.enum(JOB_ACTIONS),
    kind: z.enum(JOB_OBSERVATION_KINDS),
    upstreamCode,
    atomId: hex32.nullable(),
    transactionHash: hex32.nullable(),
    observedAt: rfc3339,
  })
  // Mirrors the producer constraint `check (state <> 'CONFIRMED' or transaction_hash is not null)`.
  .refine((o) => o.kind !== "CONFIRMED" || o.transactionHash !== null);

export const PreflightCheckSchema = z.strictObject({
  name: z.string().regex(PREFLIGHT_CHECK_NAME_PATTERN),
  passed: z.boolean(),
  code: upstreamCode,
});

export const PreflightObservationSchema = z
  .strictObject({
    jobRef: z.string().regex(JOB_REF_PATTERN),
    action: z.enum(JOB_ACTIONS),
    wouldSucceed: z.boolean(),
    checks: z.array(PreflightCheckSchema).max(32),
    observedAt: rfc3339,
  })
  // A "would succeed" verdict must be backed by at least one check, all passed.
  .refine((o) => !o.wouldSucceed || (o.checks.length > 0 && o.checks.every((c) => c.passed)));

export function toSessionBinding(v: z.output<typeof SessionBindingSchema>): SessionBinding {
  return { sessionRef: v.sessionRef, chainId: v.chainId, sessionId: v.sessionId };
}

export function toJobObservation(v: z.output<typeof JobObservationSchema>): JobObservation {
  return {
    jobRef: v.jobRef,
    action: v.action,
    kind: v.kind,
    upstreamCode: v.upstreamCode,
    atomId: v.atomId,
    transactionHash: v.transactionHash,
    observedAt: v.observedAt,
  };
}

export function toPreflightObservation(v: z.output<typeof PreflightObservationSchema>): PreflightObservation {
  return {
    jobRef: v.jobRef,
    action: v.action,
    wouldSucceed: v.wouldSucceed,
    checks: v.checks.map((c) => ({ name: c.name, passed: c.passed, code: c.code })),
    observedAt: v.observedAt,
  };
}

// ------------------------------------------------------------ error envelope

/**
 * Closed backend error vocabulary. Each code is bound to exactly one HTTP
 * status; an envelope whose status/code pair is not in this table is a
 * contract violation (treated as an invalid body).
 *
 * | code                     | HTTP | read methods → AtpError                          | jobs/execute → AtpError                           |
 * | ------------------------ | ---- | ------------------------------------------------ | ------------------------------------------------- |
 * | INVALID_REQUEST          | 400  | INVALID_INPUT BACKEND_REQUEST_INVALID            | same (explicit rejection, nothing done)           |
 * | SERVICE_UNAUTHENTICATED  | 401  | DEPENDENCY_UNAVAILABLE BACKEND_SERVICE_AUTH_FAILED (OUR credential, not the user's) | same |
 * | SERVICE_FORBIDDEN        | 403  | DEPENDENCY_UNAVAILABLE BACKEND_SERVICE_AUTH_FAILED | same                                            |
 * | CALLER_NOT_LINKED        | 403  | FORBIDDEN CALLER_NOT_LINKED                      | same                                              |
 * | REFERENCE_NOT_ACCESSIBLE | 403  | FORBIDDEN REFERENCE_NOT_ACCESSIBLE (unowned == nonexistent) | same                                   |
 * | REQUEST_ID_CONFLICT      | 409  | INVALID_INPUT REQUEST_ID_REUSED                  | same                                              |
 * | STALE_STATE              | 409  | STALE_STATE BACKEND_STALE_STATE                  | same                                              |
 * | RECONCILIATION_REQUIRED  | 409  | RECONCILIATION_REQUIRED BACKEND_RECONCILIATION_REQUIRED | same                                       |
 * | BLOCKED_INTEGRATION      | 422  | BLOCKED_INTEGRATION BACKEND_BLOCKED_INTEGRATION  | same                                              |
 * | BLOCKED_AUTHORITY        | 422  | BLOCKED_AUTHORITY BACKEND_BLOCKED_AUTHORITY      | same                                              |
 * | BLOCKED_POLICY           | 422  | BLOCKED_POLICY BACKEND_BLOCKED_POLICY            | same                                              |
 * | RATE_LIMITED             | 429  | RATE_LIMITED BACKEND_RATE_LIMITED (retrySafe = envelope.retryable) | same               |
 * | INTERNAL_ERROR           | 500  | DEPENDENCY_UNAVAILABLE BACKEND_UNAVAILABLE (retrySafe = envelope.retryable) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 * | UNAVAILABLE              | 503  | DEPENDENCY_UNAVAILABLE BACKEND_UNAVAILABLE (retrySafe = envelope.retryable) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 *
 * Anything that is not a well-formed envelope (any non-200 status, redirect,
 * wrong content type, oversized or unparsable body, unknown field, unknown
 * code, status/code mismatch) maps, for read methods, to
 * DEPENDENCY_UNAVAILABLE BACKEND_RESPONSE_INVALID (retrySafe: true — reads
 * have no effect) and, for jobs/execute, to RECONCILIATION_REQUIRED
 * EXECUTION_OUTCOME_UNKNOWN (retrySafe: false). An unknown outcome is never
 * reported as "no effect".
 */
export const BACKEND_ERROR_CODES = [
  "INVALID_REQUEST",
  "SERVICE_UNAUTHENTICATED",
  "SERVICE_FORBIDDEN",
  "CALLER_NOT_LINKED",
  "REFERENCE_NOT_ACCESSIBLE",
  "REQUEST_ID_CONFLICT",
  "STALE_STATE",
  "RECONCILIATION_REQUIRED",
  "BLOCKED_INTEGRATION",
  "BLOCKED_AUTHORITY",
  "BLOCKED_POLICY",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "UNAVAILABLE",
] as const;
export type BackendErrorCode = (typeof BACKEND_ERROR_CODES)[number];

export interface BackendErrorRule {
  readonly status: number;
  readonly category: ErrorCategory;
  readonly reason: string;
  /** Upper bound for retrySafe on read methods; the envelope's `retryable` can only lower it. */
  readonly retryable: boolean;
  /** True when, for jobs/execute, this answer means the outcome is unknown (5xx). */
  readonly executeOutcomeUnknown: boolean;
}

export const BACKEND_ERROR_TABLE: Readonly<Record<BackendErrorCode, BackendErrorRule>> = {
  INVALID_REQUEST: { status: 400, category: "INVALID_INPUT", reason: "BACKEND_REQUEST_INVALID", retryable: false, executeOutcomeUnknown: false },
  SERVICE_UNAUTHENTICATED: { status: 401, category: "DEPENDENCY_UNAVAILABLE", reason: "BACKEND_SERVICE_AUTH_FAILED", retryable: false, executeOutcomeUnknown: false },
  SERVICE_FORBIDDEN: { status: 403, category: "DEPENDENCY_UNAVAILABLE", reason: "BACKEND_SERVICE_AUTH_FAILED", retryable: false, executeOutcomeUnknown: false },
  CALLER_NOT_LINKED: { status: 403, category: "FORBIDDEN", reason: "CALLER_NOT_LINKED", retryable: false, executeOutcomeUnknown: false },
  REFERENCE_NOT_ACCESSIBLE: { status: 403, category: "FORBIDDEN", reason: REFERENCE_NOT_ACCESSIBLE, retryable: false, executeOutcomeUnknown: false },
  REQUEST_ID_CONFLICT: { status: 409, category: "INVALID_INPUT", reason: "REQUEST_ID_REUSED", retryable: false, executeOutcomeUnknown: false },
  STALE_STATE: { status: 409, category: "STALE_STATE", reason: "BACKEND_STALE_STATE", retryable: false, executeOutcomeUnknown: false },
  RECONCILIATION_REQUIRED: { status: 409, category: "RECONCILIATION_REQUIRED", reason: "BACKEND_RECONCILIATION_REQUIRED", retryable: false, executeOutcomeUnknown: false },
  BLOCKED_INTEGRATION: { status: 422, category: "BLOCKED_INTEGRATION", reason: "BACKEND_BLOCKED_INTEGRATION", retryable: false, executeOutcomeUnknown: false },
  BLOCKED_AUTHORITY: { status: 422, category: "BLOCKED_AUTHORITY", reason: "BACKEND_BLOCKED_AUTHORITY", retryable: false, executeOutcomeUnknown: false },
  BLOCKED_POLICY: { status: 422, category: "BLOCKED_POLICY", reason: "BACKEND_BLOCKED_POLICY", retryable: false, executeOutcomeUnknown: false },
  RATE_LIMITED: { status: 429, category: "RATE_LIMITED", reason: "BACKEND_RATE_LIMITED", retryable: true, executeOutcomeUnknown: false },
  INTERNAL_ERROR: { status: 500, category: "DEPENDENCY_UNAVAILABLE", reason: "BACKEND_UNAVAILABLE", retryable: true, executeOutcomeUnknown: true },
  UNAVAILABLE: { status: 503, category: "DEPENDENCY_UNAVAILABLE", reason: "BACKEND_UNAVAILABLE", retryable: true, executeOutcomeUnknown: true },
};

export const ErrorEnvelopeSchema = z.strictObject({
  error: z.strictObject({
    code: z.enum(BACKEND_ERROR_CODES),
    retryable: z.boolean(),
  }),
});
