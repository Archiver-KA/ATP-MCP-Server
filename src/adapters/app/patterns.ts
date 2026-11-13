/**
 * Adapter-local patterns. The identifier grammar (references, request id,
 * upstream codes, hex) lives in src/core/references.ts and is re-exported here
 * for compatibility; schemas/application-adapter-api-v1.openapi.json carries
 * the identical `pattern` strings (asserted by tests).
 */
export {
  HEX32_PATTERN,
  JOB_REF_PATTERN,
  PREFLIGHT_CHECK_NAME_PATTERN,
  REQUEST_ID_PATTERN,
  SESSION_REF_PATTERN,
  UPSTREAM_CODE_PATTERN,
  isJobRef,
  isRequestId,
  isSessionRef,
} from "../../core/references.ts";

/** RFC 3339 date-time with mandatory offset. Calendar validity is checked separately. */
export const RFC3339_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
/** Inbound caller assertion fields (issuer URL, subject, client id) — printable ASCII only, bounded. */
export const CALLER_FIELD_PATTERN = /^[\x21-\x7e]{1,512}$/;
