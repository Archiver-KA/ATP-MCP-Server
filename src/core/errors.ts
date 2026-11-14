/**
 * Deterministic MCP adapter error vocabulary (docs/protocol/TOOL_CATALOG.md).
 * These are NOT ATP custom errors, signer statuses or database enums.
 */
export const ERROR_CATEGORIES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "INVALID_INPUT",
  "UNSUPPORTED_PROTOCOL",
  "UNSUPPORTED_DEPLOYMENT",
  "BLOCKED_INTEGRATION",
  "BLOCKED_AUTHORITY",
  "BLOCKED_POLICY",
  "STALE_STATE",
  "RECONCILIATION_REQUIRED",
  "RATE_LIMITED",
  "DEPENDENCY_UNAVAILABLE",
] as const;

export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

/** Stable machine code: upper snake case, no free text, never caller data. */
export const REASON_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;

export interface AtpErrorOptions {
  /**
   * True only when repeating the identical request is proven to have no
   * additional effect (pure reads, rate limiting). Unknown errors are never
   * retry-safe. Defaults to false.
   */
  readonly retrySafe?: boolean;
  /** Internal diagnostic detail for redacted telemetry only; never returned to the model. */
  readonly internalDetail?: string;
  readonly cause?: unknown;
}

/**
 * The only error type that may cross a layer boundary. Anything else that is
 * thrown is treated as an unclassified failure and mapped fail-closed by the
 * tool dispatcher (never retry-safe, never detailed to the caller).
 */
export class AtpError extends Error {
  readonly category: ErrorCategory;
  readonly reasonCode: string;
  readonly retrySafe: boolean;
  readonly internalDetail: string | undefined;

  constructor(category: ErrorCategory, reasonCode: string, options: AtpErrorOptions = {}) {
    super(`${category}:${reasonCode}`, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AtpError";
    if (!REASON_CODE_PATTERN.test(reasonCode)) {
      // A malformed code is a programming error; never echo it.
      this.category = "DEPENDENCY_UNAVAILABLE";
      this.reasonCode = "INTERNAL_REASON_CODE_INVALID";
      this.retrySafe = false;
      this.internalDetail = undefined;
      return;
    }
    this.category = category;
    this.reasonCode = reasonCode;
    this.retrySafe = options.retrySafe ?? false;
    this.internalDetail = options.internalDetail;
  }
}

export function isAtpError(value: unknown): value is AtpError {
  return value instanceof AtpError;
}

/**
 * Failures an ApplicationBackend raises ONLY before the request could have
 * left the process (fetch never invoked), each bound to its one category.
 * On the execute path the tool layer (src/tools/handlers.ts mapExecuteFailure)
 * reports these as what they are — provably not sent — instead of widening
 * them to RECONCILIATION_REQUIRED; still never retry-safe there.
 * Adapters MUST NOT use these codes on any path after the network call was
 * attempted (asserted by tests/integration/backend-presend.test.ts), and no
 * backend error envelope maps to one of them.
 */
export const PRE_SEND_FAILURES = {
  /** The caller's signal was already aborted; nothing was dispatched. */
  EXECUTION_NOT_SENT: "DEPENDENCY_UNAVAILABLE",
  /** The verified caller did not satisfy CALLER_IDENTITY_PATTERN (unreachable for a verified token). */
  CALLER_ASSERTION_INVALID: "DEPENDENCY_UNAVAILABLE",
  JOB_REF_INVALID: "INVALID_INPUT",
  REQUEST_ID_INVALID: "INVALID_INPUT",
} as const satisfies Readonly<Record<string, ErrorCategory>>;

export type PreSendReasonCode = keyof typeof PRE_SEND_FAILURES;

export const PRE_SEND_REASON_CODES: readonly PreSendReasonCode[] = Object.freeze(["EXECUTION_NOT_SENT", "CALLER_ASSERTION_INVALID", "JOB_REF_INVALID", "REQUEST_ID_INVALID"]);

function isPreSendReasonCode(code: string): code is PreSendReasonCode {
  return PRE_SEND_REASON_CODES.some((candidate) => candidate === code);
}

/** Builds a pre-send failure with its bound category (never retry-safe). */
export function preSendError(reasonCode: PreSendReasonCode, options: Pick<AtpErrorOptions, "internalDetail"> = {}): AtpError {
  return new AtpError(PRE_SEND_FAILURES[reasonCode], reasonCode, { retrySafe: false, ...options });
}

/** True only for an AtpError whose reason code is a pre-send code AND whose category is the one bound to it. */
export function isPreSendFailure(value: unknown): value is AtpError {
  return isAtpError(value) && isPreSendReasonCode(value.reasonCode) && PRE_SEND_FAILURES[value.reasonCode] === value.category;
}

/** The single "unowned or nonexistent reference" code an owning backend reports (src/adapters/app/contract.ts). */
export const REFERENCE_NOT_ACCESSIBLE = "REFERENCE_NOT_ACCESSIBLE";
