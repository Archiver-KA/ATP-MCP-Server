/**
 * Single source of the identifier grammar shared by every layer:
 * the tool input/output schemas (src/tools/schemas.ts and the generated
 * schemas/tools/*.json), the application backend adapter (src/adapters/app),
 * the audit sink, and schemas/application-adapter-api-v1.openapi.json.
 * tests/contracts/references-single-source.test.ts asserts that the generated
 * tool schemas, the OpenAPI document and these constants carry identical
 * `pattern` strings.
 *
 * Reference grammar: dot-separated segments of [A-Za-z0-9_:-]; first character
 * is alphanumeric; no empty segment (so no "..", no leading/trailing dot). A
 * reference can therefore never look like a path traversal, URL,
 * percent-escape, userinfo or header break. The length bound is part of the
 * expression (lookahead) so a single RegExp test is complete.
 *
 * Every pattern is anchored, ASCII-only and free of the `u`/`v` flags so its
 * `.source` is valid both as an ECMAScript RegExp and as a JSON Schema
 * `pattern`.
 */

/** Opaque reference to an application-owned job. */
export const JOB_REF_PATTERN = /^(?=.{1,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;
/** Opaque reference to an application-owned delegation session binding. */
export const SESSION_REF_PATTERN = /^(?=.{1,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;
/** MCP replay key only (never job identity, intent salt, nonce or lease). A UUID matches. */
export const REQUEST_ID_PATTERN = /^(?=.{8,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;
/**
 * Server-generated correlation id (crypto.randomUUID() in the transport).
 * Same grammar as a request id but without the minimum length; it is safe as
 * an HTTP header value and as a JSON string.
 */
export const CORRELATION_ID_PATTERN = /^(?=.{1,128}$)[A-Za-z0-9][A-Za-z0-9_:-]*(?:\.[A-Za-z0-9_:-]+)*$/;
/** Producer codes as constrained by the Sinera ledger (`outcome ~ '^[A-Z][A-Z_]{2,63}$'`). */
export const UPSTREAM_CODE_PATTERN = /^[A-Z][A-Z_]{2,63}$/;
/** Name of one preflight check reported by the backend. */
export const PREFLIGHT_CHECK_NAME_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;
/** 32-byte lowercase hex (Atom id, session id, bytes32 scopes, transaction hash). */
export const HEX32_PATTERN = /^0x[0-9a-f]{64}$/;
/** 20-byte lowercase hex address. */
export const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/;

export const MAX_REF_LENGTH = 128;

/** Upper bound of one caller-identity field; equals the client-registry bound in src/config.ts. */
export const MAX_CALLER_IDENTITY_LENGTH = 255;
/**
 * Caller identity (OAuth `iss`, `sub`, client id): visible ASCII without
 * spaces, 1..255 characters. The token verifier (src/auth/jwt-verifier.ts)
 * denies a token whose subject or client id falls outside it, the backend
 * adapter's caller pre-flight (src/adapters/app/http.ts) applies the very same
 * RegExp, and the OpenAPI CallerAssertion carries its `.source`; so every
 * verified caller can be asserted to a backend and nothing else can.
 */
export const CALLER_IDENTITY_PATTERN = /^[\x21-\x7e]{1,255}$/;

function matches(pattern: RegExp, value: unknown): value is string {
  return typeof value === "string" && pattern.test(value);
}

export function isCallerIdentity(value: unknown): value is string {
  return matches(CALLER_IDENTITY_PATTERN, value);
}

export function isJobRef(value: unknown): value is string {
  return matches(JOB_REF_PATTERN, value);
}

export function isSessionRef(value: unknown): value is string {
  return matches(SESSION_REF_PATTERN, value);
}

export function isRequestId(value: unknown): value is string {
  return matches(REQUEST_ID_PATTERN, value);
}

export function isCorrelationId(value: unknown): value is string {
  return matches(CORRELATION_ID_PATTERN, value);
}

export function isUpstreamCode(value: unknown): value is string {
  return matches(UPSTREAM_CODE_PATTERN, value);
}

export function isHex32(value: unknown): value is `0x${string}` {
  return matches(HEX32_PATTERN, value);
}

export function isAddress(value: unknown): value is `0x${string}` {
  return matches(ADDRESS_PATTERN, value);
}
