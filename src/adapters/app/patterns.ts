/**
 * Opaque-reference grammar shared by the tools layer, the HTTP adapter and
 * schemas/application-adapter-api-v1.openapi.json (the OpenAPI `pattern`
 * strings are asserted identical to these `.source` values by tests).
 *
 * Grammar: dot-separated segments of [A-Za-z0-9_:-]; first character is
 * alphanumeric; no empty segment (so no "..", no leading/trailing dot). This is
 * deliberately stricter than a plain character class: a reference can never
 * look like a path traversal, URL, percent-escape, userinfo or header break.
 * The length bound is part of the expression (lookahead) so a single RegExp
 * test is complete.
 */
export const JOB_REF_PATTERN = /^(?=.{1,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;
export const SESSION_REF_PATTERN = /^(?=.{1,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;
/** MCP replay key only (never job identity, intent salt, nonce or lease). A UUID matches. */
export const REQUEST_ID_PATTERN = /^(?=.{8,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;

/** Producer codes as constrained by the Sinera ledger (`outcome ~ '^[A-Z][A-Z_]{2,63}$'`). */
export const UPSTREAM_CODE_PATTERN = /^[A-Z][A-Z_]{2,63}$/;
/** Name of one preflight check reported by the backend. */
export const PREFLIGHT_CHECK_NAME_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;
/** 32-byte lowercase hex (Atom id, session id, transaction hash). */
export const HEX32_PATTERN = /^0x[0-9a-f]{64}$/;
/** RFC 3339 date-time with mandatory offset. Calendar validity is checked separately. */
export const RFC3339_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
/** Inbound caller assertion fields (issuer URL, subject, client id) — printable ASCII only, bounded. */
export const CALLER_FIELD_PATTERN = /^[\x21-\x7e]{1,512}$/;

export function isJobRef(value: unknown): value is string {
  return typeof value === "string" && JOB_REF_PATTERN.test(value);
}

export function isSessionRef(value: unknown): value is string {
  return typeof value === "string" && SESSION_REF_PATTERN.test(value);
}

export function isRequestId(value: unknown): value is string {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value);
}
