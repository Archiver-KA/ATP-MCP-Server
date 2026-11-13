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
