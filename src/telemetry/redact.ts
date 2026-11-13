/**
 * Free-text redaction for internal diagnostics (AuditEvent.internalDetail and
 * other string fields). Defense in depth: callers must not put secrets in
 * diagnostics in the first place.
 *
 * Decisions (documented, tested in tests/security/redaction-*.test.ts):
 *  - URLs: userinfo, query string and fragment are removed; an unparsable
 *    URL-looking token is replaced entirely.
 *  - `Bearer <x>` / `Basic <x>` and key=value / key: value pairs whose key
 *    names a credential (authorization, token, secret, password, api key,
 *    lease token, signature, cookie) have their value removed.
 *  - JWT/JWS/JWE-shaped strings (base64url "eyJ…" runs) are removed, even if
 *    truncated.
 *  - Hex runs of 64 or more digits (with or without 0x) are removed. This
 *    catches 65-byte signatures and 32-byte secrets; it also removes 32-byte
 *    hashes (Atom ids, session ids, tx hashes) from FREE TEXT, which is
 *    accepted because those identifiers travel in dedicated audit fields.
 *    20-byte addresses (40 hex) are kept.
 *  - UUIDs are removed: inside free text a UUID may be a lease token, and
 *    correlation ids already travel in their own field.
 *  - Any other run of >= 32 token characters [A-Za-z0-9_~+=-] that contains
 *    both a letter and a digit is treated as a credential and removed, except
 *    a 0x-prefixed 20-byte address. "/" and "." delimit runs so URL paths and
 *    host names survive; a dotted token (JWT) is covered by the JWT rule.
 *    Short reason codes and ordinary words are kept.
 *  - Control characters are replaced by a space (no log-line injection).
 *  - Inputs larger than MAX_REDACT_INPUT are dropped entirely (bounded work,
 *    and no secret can survive a cut-off boundary); output is truncated to
 *    `maxLength` characters after redaction.
 */

export const MAX_REDACT_INPUT = 65_536;
export const DEFAULT_REDACT_MAX_LENGTH = 512;

const URL_TOKEN = /\b[a-zA-Z][a-zA-Z0-9+.-]{1,15}:\/\/[^\s"'<>`]+/g;
const AUTH_SCHEME = /\b(Bearer|Basic|Token)\s+[^\s"',;]+/gi;
const CREDENTIAL_PAIR =
  /\b((?:x-)?(?:authorization|auth|access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|client[_-]?secret|password|passwd|pwd|api[_-]?key|apikey|lease[_-]?token|leasetoken|signature|sig|cookie|set-cookie|private[_-]?key|service[_-]?token))(["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi;
const JWT_LIKE = /\beyJ[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]*){0,4}/g;
const LONG_HEX = /\b(?:0x)?[0-9a-fA-F]{64,}\b/g;
const UUID = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
const OPAQUE_TOKEN = /[A-Za-z0-9_~+=-]{32,}/g;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const CONTROL = /[\x00-\x1f\x7f\u2028\u2029]/g;

function redactUrl(match: string): string {
  try {
    const url = new URL(match);
    const query = url.search !== "" || url.hash !== "" ? "?[REDACTED]" : "";
    return `${url.protocol}//${url.host}${url.pathname}${query}`;
  } catch {
    return "[REDACTED_URL]";
  }
}

function redactOpaque(match: string): string {
  if (ADDRESS.test(match)) return match;
  return /[A-Za-z]/.test(match) && /[0-9]/.test(match) ? "[REDACTED]" : match;
}

export function redact(input: unknown, maxLength: number = DEFAULT_REDACT_MAX_LENGTH): string {
  try {
    if (typeof input !== "string") return "";
    const limit = Number.isInteger(maxLength) && maxLength > 0 ? Math.min(maxLength, MAX_REDACT_INPUT) : DEFAULT_REDACT_MAX_LENGTH;
    if (input.length > MAX_REDACT_INPUT) return "[REDACTED_OVERSIZE]";
    let text = input.replace(CONTROL, " ");
    text = text.replace(URL_TOKEN, redactUrl);
    text = text.replace(AUTH_SCHEME, (_m, scheme: string) => `${scheme} [REDACTED]`);
    text = text.replace(CREDENTIAL_PAIR, (_m, key: string, sep: string) => `${key}${sep}[REDACTED]`);
    text = text.replace(JWT_LIKE, "[REDACTED_JWT]");
    text = text.replace(LONG_HEX, "[REDACTED_HEX]");
    text = text.replace(UUID, "[REDACTED_UUID]");
    text = text.replace(OPAQUE_TOKEN, redactOpaque);
    if (text.length > limit) {
      text = `${text.slice(0, limit)}…[TRUNCATED]`;
    }
    return text;
  } catch {
    return "[REDACTION_FAILED]";
  }
}
