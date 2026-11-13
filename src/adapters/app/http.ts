/**
 * HTTP client for "ATP MCP Application Adapter API v1"
 * (schemas/application-adapter-api-v1.openapi.json — DESIGN_PROPOSAL).
 *
 * Constructed only when the operator configured an origin and a per-application
 * service credential for a backend that implements the contract. It holds no
 * authority: the backend decides ownership, idempotency, claims and leases.
 *
 * Egress rules (enforced here, not trusted to the caller):
 *  - the request URL is always `new URL(<constant path>, <configured origin>)`;
 *    no caller-supplied string reaches the URL, a header name or the method;
 *  - `redirect: "error"`, and a response whose final URL origin differs from
 *    the configured origin (or that is flagged redirected / 3xx) is rejected;
 *  - outbound headers are exactly: authorization (service credential),
 *    content-type, accept, x-atp-mcp-request-id (the MCP tool call's
 *    server-generated correlation id when supplied and valid per
 *    CORRELATION_ID_PATTERN, otherwise a fresh UUID).
 *    The inbound MCP bearer is never available here and never forwarded;
 *  - the body is `{ caller: {issuer, subject, clientId}, <validated refs> }`.
 *
 * Retries: NONE, on every method. jobs/execute must never be retried by MCP
 * (an unknown outcome is reconciled by the owning backend, not re-sent). Read
 * methods also do not retry: their errors are marked retrySafe so the caller
 * (tool layer / MCP client) can decide, which keeps work per tool call bounded
 * to exactly one outbound request and keeps the behaviour deterministic.
 *
 * Error mapping: see BACKEND_ERROR_TABLE in ./contract.ts. Summary of the
 * non-envelope rows:
 *
 * | failure                                         | read methods                                   | jobs/execute                                       |
 * | ----------------------------------------------- | ---------------------------------------------- | -------------------------------------------------- |
 * | invalid ref / request id (before any I/O)       | INVALID_INPUT *_INVALID                        | INVALID_INPUT JOB_REF_INVALID / REQUEST_ID_INVALID (pre-send) |
 * | caller assertion outside CALLER_IDENTITY_PATTERN | DEPENDENCY_UNAVAILABLE CALLER_ASSERTION_INVALID | same (pre-send)                                    |
 * | caller signal already aborted (before fetch)    | DEPENDENCY_UNAVAILABLE BACKEND_REQUEST_ABORTED (retrySafe) | DEPENDENCY_UNAVAILABLE EXECUTION_NOT_SENT (pre-send) |
 * | timeout                                         | DEPENDENCY_UNAVAILABLE BACKEND_TIMEOUT (retrySafe) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 * | abort after fetch was invoked                   | DEPENDENCY_UNAVAILABLE BACKEND_REQUEST_ABORTED (retrySafe) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 * | network error / redirect / foreign origin       | DEPENDENCY_UNAVAILABLE BACKEND_UNREACHABLE / BACKEND_RESPONSE_INVALID (retrySafe) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 * | wrong content-type / oversized / non-JSON / schema violation / non-envelope error | DEPENDENCY_UNAVAILABLE BACKEND_RESPONSE_INVALID (retrySafe) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 * | echoed jobRef/sessionRef differs (confused deputy) | DEPENDENCY_UNAVAILABLE BACKEND_REFERENCE_MISMATCH (not retrySafe) | RECONCILIATION_REQUIRED EXECUTION_OUTCOME_UNKNOWN |
 *
 * "(pre-send)" rows use PRE_SEND_REASON_CODES (src/core/errors.ts, built with
 * preSendError) and are raised only before fetch is invoked; the tool layer
 * reports them on jobs/execute as their own category (provably not sent,
 * retrySafe: false) instead of RECONCILIATION_REQUIRED. No other path in this
 * module uses those codes (tests/integration/backend-presend.test.ts).
 *
 * The service token lives only in this module's closure: it is not a property
 * of the returned object and is never placed in an error or diagnostic.
 */
import { randomUUID } from "node:crypto";
import { AtpError, preSendError } from "../../core/errors.ts";
import { APPLICATIONS } from "../../core/types.ts";
import type { ApplicationBackend, BackendCallOptions } from "../../core/ports.ts";
import { isCorrelationId } from "../../core/references.ts";
import type {
  Application,
  CallerAssertion,
  JobObservation,
  PreflightObservation,
  SessionBinding,
} from "../../core/types.ts";
import {
  BACKEND_ERROR_TABLE,
  CORRELATION_HEADER,
  ErrorEnvelopeSchema,
  JobObservationSchema,
  OPERATION_PATHS,
  PreflightObservationSchema,
  SessionBindingSchema,
  toJobObservation,
  toPreflightObservation,
  toSessionBinding,
} from "./contract.ts";
import type { Operation } from "./contract.ts";
import { CALLER_FIELD_PATTERN, isJobRef, isRequestId, isSessionRef } from "./patterns.ts";

export interface HttpApplicationBackendOptions {
  readonly application: Application;
  /** Origin of the owning backend, e.g. "https://api.example.test". https only (http only for localhost/127.0.0.1). */
  readonly baseUrl: string;
  /** Per-application service credential issued by the owning backend. Never the MCP bearer. */
  readonly serviceToken: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Whole-exchange deadline (headers + body). Default 10 000 ms, range 1..120 000. */
  readonly timeoutMs?: number;
  /** Response body cap enforced while streaming. Default 65 536, range 256..1 048 576. */
  readonly maxResponseBytes?: number;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 65_536;

const SERVICE_TOKEN_PATTERN = /^[\x21-\x7e]{16,4096}$/;
const LOCAL_HTTP_HOSTS = new Set(["localhost", "127.0.0.1"]);
const JSON_CONTENT_TYPE = /^application\/json\s*(?:;\s*charset\s*=\s*"?utf-8"?\s*)?$/i;

type Mode = "read" | "execute";

/** Internal-only failure classification; never crosses the module boundary. */
type Failure =
  | "timeout"
  | "aborted"
  | "network"
  | "invalid"
  | "mismatch";

class ExchangeFailure extends Error {
  readonly failure: Failure;
  readonly detail: string;
  constructor(failure: Failure, detail: string) {
    super(failure);
    this.failure = failure;
    this.detail = detail;
  }
}

function isApplication(value: unknown): value is Application {
  return typeof value === "string" && APPLICATIONS.some((a) => a === value);
}

function configError(application: string, detail: string): AtpError {
  const app = isApplication(application) ? application.toUpperCase() : "UNKNOWN";
  return new AtpError("BLOCKED_INTEGRATION", `${app}_BACKEND_CONFIG_INVALID`, { internalDetail: detail });
}

function boundedInt(value: number | undefined, fallback: number, min: number, max: number): number | undefined {
  if (value === undefined) return fallback;
  return Number.isInteger(value) && value >= min && value <= max ? value : undefined;
}

function parseOrigin(application: Application, baseUrl: unknown): string {
  if (typeof baseUrl !== "string" || baseUrl.length > 2048 || /[\s\x00-\x1f\x7f]/.test(baseUrl)) {
    throw configError(application, "baseUrl must be a plain URL string");
  }
  if (baseUrl.includes("?") || baseUrl.includes("#") || baseUrl.includes("@")) {
    throw configError(application, "baseUrl must not contain userinfo, query or fragment");
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw configError(application, "baseUrl is not a URL");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw configError(application, "baseUrl must not contain userinfo, query or fragment");
  }
  if (url.pathname !== "/") {
    throw configError(application, "baseUrl must be an origin without a path");
  }
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOCAL_HTTP_HOSTS.has(url.hostname)) return url.origin;
  throw configError(application, "baseUrl must use https (http is allowed only for localhost)");
}

function copyCaller(caller: CallerAssertion): { issuer: string; subject: string; clientId: string } | undefined {
  // Copy exactly three fields: a richer object (e.g. AuthenticatedCaller with scopes) never leaks downstream.
  const issuer: unknown = caller.issuer;
  const subject: unknown = caller.subject;
  const clientId: unknown = caller.clientId;
  if (
    typeof issuer !== "string" ||
    typeof subject !== "string" ||
    typeof clientId !== "string" ||
    !CALLER_FIELD_PATTERN.test(issuer) ||
    !CALLER_FIELD_PATTERN.test(subject) ||
    !CALLER_FIELD_PATTERN.test(clientId)
  ) {
    return undefined;
  }
  return { issuer, subject, clientId };
}

type ReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>;

/** Rejects as soon as `signal` aborts, so a stalled body cannot outlive the deadline. */
function readOrAbort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
): Promise<ReadResult> {
  if (signal.aborted) return Promise.reject(new ExchangeFailure("aborted", "aborted while reading"));
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(new ExchangeFailure("aborted", "aborted while reading"));
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function readBounded(response: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null && (!/^\d{1,15}$/.test(declared) || Number(declared) > maxBytes)) {
    await response.body?.cancel().catch(() => undefined);
    throw new ExchangeFailure("invalid", "response too large (declared)");
  }
  const body = response.body;
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: ReadResult;
    try {
      chunk = await readOrAbort(reader, signal);
    } catch (error) {
      reader.cancel().catch(() => undefined);
      throw error;
    }
    const { done, value } = chunk;
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ExchangeFailure("invalid", "response too large (streamed)");
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new ExchangeFailure("invalid", "response is not UTF-8");
  }
}

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    throw new ExchangeFailure("invalid", "response is not JSON");
  }
}

export function createHttpApplicationBackend(options: HttpApplicationBackendOptions): ApplicationBackend {
  const application = options.application;
  if (!isApplication(application)) {
    throw configError("", "unknown application");
  }
  const APP = application.toUpperCase();
  const origin = parseOrigin(application, options.baseUrl);
  const timeoutOption = boundedInt(options.timeoutMs, DEFAULT_TIMEOUT_MS, 1, 120_000);
  const maxBytesOption = boundedInt(options.maxResponseBytes, DEFAULT_MAX_RESPONSE_BYTES, 256, 1_048_576);
  if (timeoutOption === undefined) throw configError(application, "timeoutMs out of range");
  if (maxBytesOption === undefined) throw configError(application, "maxResponseBytes out of range");
  const timeoutMs: number = timeoutOption;
  const maxResponseBytes: number = maxBytesOption;
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  if (typeof fetchImpl !== "function") throw configError(application, "fetch is not a function");

  // Closure-only secret. Validated so it cannot break a header line.
  const serviceToken: unknown = options.serviceToken;
  if (typeof serviceToken !== "string" || !SERVICE_TOKEN_PATTERN.test(serviceToken)) {
    throw configError(application, "serviceToken missing or malformed");
  }
  const authorization = `Bearer ${serviceToken}`;

  function afterSendError(mode: Mode, failure: ExchangeFailure): AtpError {
    if (mode === "execute") {
      return new AtpError("RECONCILIATION_REQUIRED", "EXECUTION_OUTCOME_UNKNOWN", {
        retrySafe: false,
        internalDetail: `${APP} jobs/execute outcome unknown: ${failure.failure}: ${failure.detail}`,
      });
    }
    switch (failure.failure) {
      case "timeout":
        return new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_TIMEOUT", { retrySafe: true, internalDetail: `${APP} ${failure.detail}` });
      case "aborted":
        return new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_REQUEST_ABORTED", { retrySafe: true, internalDetail: `${APP} ${failure.detail}` });
      case "network":
        return new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_UNREACHABLE", { retrySafe: true, internalDetail: `${APP} ${failure.detail}` });
      case "mismatch":
        return new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_REFERENCE_MISMATCH", { retrySafe: false, internalDetail: `${APP} ${failure.detail}` });
      case "invalid":
        return new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_INVALID", { retrySafe: true, internalDetail: `${APP} ${failure.detail}` });
    }
  }

  function envelopeError(mode: Mode, status: number, payload: unknown): AtpError {
    const parsed = ErrorEnvelopeSchema.safeParse(payload);
    if (!parsed.success) {
      return afterSendError(mode, new ExchangeFailure("invalid", `HTTP ${status} without a valid error envelope`));
    }
    const code = parsed.data.error.code;
    const rule = BACKEND_ERROR_TABLE[code];
    if (rule.status !== status) {
      return afterSendError(mode, new ExchangeFailure("invalid", `error code ${code} with HTTP ${status}`));
    }
    if (mode === "execute" && rule.executeOutcomeUnknown) {
      return afterSendError(mode, new ExchangeFailure("invalid", `backend ${code}`));
    }
    return new AtpError(rule.category, rule.reason, {
      retrySafe: rule.retryable && parsed.data.error.retryable,
      internalDetail: `${APP} backend ${code} HTTP ${status}`,
    });
  }

  /** Performs exactly one POST. Returns the parsed JSON of a 200 response. */
  async function exchange(operation: Operation, body: string, mode: Mode, options: BackendCallOptions | undefined): Promise<unknown> {
    const signal = options?.signal;
    // Never trust the caller's string as a header value: only the core grammar passes.
    const requestId = isCorrelationId(options?.correlationId) ? options.correlationId : randomUUID();
    if (signal?.aborted === true) {
      throw mode === "execute"
        ? preSendError("EXECUTION_NOT_SENT", { internalDetail: `${APP} aborted before send` })
        : new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_REQUEST_ABORTED", { retrySafe: true, internalDetail: `${APP} aborted before send` });
    }
    const url = new URL(OPERATION_PATHS[operation], origin);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onCallerAbort = (): void => controller.abort();
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    const abortFailure = (): ExchangeFailure =>
      timedOut ? new ExchangeFailure("timeout", `timeout after ${timeoutMs} ms`) : new ExchangeFailure("aborted", "aborted by caller");

    try {
      let response: Response;
      try {
        response = await fetchImpl(url.href, {
          method: "POST",
          headers: {
            authorization,
            "content-type": "application/json",
            accept: "application/json",
            [CORRELATION_HEADER]: requestId,
          },
          body,
          redirect: "error",
          signal: controller.signal,
        });
      } catch {
        throw controller.signal.aborted ? abortFailure() : new ExchangeFailure("network", "network error");
      }

      try {
        if (response.redirected || response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
          await response.body?.cancel().catch(() => undefined);
          throw new ExchangeFailure("invalid", "redirect response");
        }
        if (response.url !== "") {
          let finalOrigin: string;
          try {
            finalOrigin = new URL(response.url).origin;
          } catch {
            finalOrigin = "";
          }
          if (finalOrigin !== origin) {
            await response.body?.cancel().catch(() => undefined);
            throw new ExchangeFailure("invalid", "response from a foreign origin");
          }
        }
        const contentType = response.headers.get("content-type");
        if (contentType === null || !JSON_CONTENT_TYPE.test(contentType)) {
          await response.body?.cancel().catch(() => undefined);
          throw new ExchangeFailure("invalid", "response content-type is not JSON");
        }
        const text = await readBounded(response, maxResponseBytes, controller.signal);
        const payload = parseJson(text);
        if (response.status === 200) return payload;
        throw envelopeError(mode, response.status, payload);
      } catch (error) {
        if (error instanceof ExchangeFailure && error.failure === "aborted") throw abortFailure();
        if (error instanceof AtpError || error instanceof ExchangeFailure) throw error;
        // Body stream failures (including abort/timeout while reading).
        throw controller.signal.aborted ? abortFailure() : new ExchangeFailure("network", "response stream error");
      }
    } catch (error) {
      if (error instanceof AtpError) throw error;
      if (error instanceof ExchangeFailure) throw afterSendError(mode, error);
      throw afterSendError(mode, new ExchangeFailure("invalid", "unclassified failure"));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  function preflightCaller(caller: CallerAssertion): { issuer: string; subject: string; clientId: string } {
    const copied = copyCaller(caller);
    if (copied === undefined) {
      throw preSendError("CALLER_ASSERTION_INVALID");
    }
    return copied;
  }

  function requireJobRef(jobRef: unknown): string {
    if (!isJobRef(jobRef)) throw preSendError("JOB_REF_INVALID");
    return jobRef;
  }

  function mismatch(mode: Mode, what: string): AtpError {
    return afterSendError(mode, new ExchangeFailure("mismatch", `echoed ${what} differs from the requested one`));
  }

  async function readJob(
    operation: "getExecutionAttempt" | "getExecutionResult",
    caller: CallerAssertion,
    jobRef: string,
    options?: BackendCallOptions,
  ): Promise<JobObservation> {
    const ref = requireJobRef(jobRef);
    const body = JSON.stringify({ caller: preflightCaller(caller), jobRef: ref });
    const payload = await exchange(operation, body, "read", options);
    const parsed = JobObservationSchema.safeParse(payload);
    if (!parsed.success) throw afterSendError("read", new ExchangeFailure("invalid", "JobObservation schema violation"));
    if (parsed.data.jobRef !== ref) throw mismatch("read", "jobRef");
    return toJobObservation(parsed.data);
  }

  const backend: ApplicationBackend = {
    application,
    available: true,

    async resolveSession(caller: CallerAssertion, sessionRef: string, options?: BackendCallOptions): Promise<SessionBinding> {
      if (!isSessionRef(sessionRef)) throw new AtpError("INVALID_INPUT", "SESSION_REF_INVALID");
      const body = JSON.stringify({ caller: preflightCaller(caller), sessionRef });
      const payload = await exchange("resolveSession", body, "read", options);
      const parsed = SessionBindingSchema.safeParse(payload);
      if (!parsed.success) throw afterSendError("read", new ExchangeFailure("invalid", "SessionBinding schema violation"));
      if (parsed.data.sessionRef !== sessionRef) throw mismatch("read", "sessionRef");
      return toSessionBinding(parsed.data);
    },

    getExecutionAttempt(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<JobObservation> {
      return readJob("getExecutionAttempt", caller, jobRef, options);
    },

    async simulateAuthorizedAction(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<PreflightObservation> {
      const ref = requireJobRef(jobRef);
      const body = JSON.stringify({ caller: preflightCaller(caller), jobRef: ref });
      const payload = await exchange("simulateAuthorizedAction", body, "read", options);
      const parsed = PreflightObservationSchema.safeParse(payload);
      if (!parsed.success) throw afterSendError("read", new ExchangeFailure("invalid", "PreflightObservation schema violation"));
      if (parsed.data.jobRef !== ref) throw mismatch("read", "jobRef");
      return toPreflightObservation(parsed.data);
    },

    async requestAuthorizedExecution(
      caller: CallerAssertion,
      request: { readonly jobRef: string; readonly requestId: string },
      options?: BackendCallOptions,
    ): Promise<JobObservation> {
      // Everything up to fetch() is provably pre-send; errors here are not reconciliation.
      const jobRef: unknown = typeof request === "object" && request !== null ? request.jobRef : undefined;
      const requestId: unknown = typeof request === "object" && request !== null ? request.requestId : undefined;
      const ref = requireJobRef(jobRef);
      if (!isRequestId(requestId)) throw preSendError("REQUEST_ID_INVALID");
      const body = JSON.stringify({ caller: preflightCaller(caller), jobRef: ref, requestId });
      const payload = await exchange("requestAuthorizedExecution", body, "execute", options);
      const parsed = JobObservationSchema.safeParse(payload);
      if (!parsed.success) throw afterSendError("execute", new ExchangeFailure("invalid", "JobObservation schema violation"));
      if (parsed.data.jobRef !== ref) throw mismatch("execute", "jobRef");
      return toJobObservation(parsed.data);
    },

    getExecutionResult(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<JobObservation> {
      return readJob("getExecutionResult", caller, jobRef, options);
    },
  };
  return Object.freeze(backend);
}
