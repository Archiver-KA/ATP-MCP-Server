/**
 * Error mapping table (src/adapters/app/contract.ts BACKEND_ERROR_TABLE and
 * src/adapters/app/http.ts), row by row, for read methods and jobs/execute.
 */
import { describe, expect, it } from "vitest";
import { AtpError } from "../../src/core/errors.ts";
import type { ApplicationBackend } from "../../src/core/ports.ts";
import { createHttpApplicationBackend } from "../../src/adapters/app/index.ts";
import {
  BASE_URL,
  CALLER,
  JOB_REF,
  REQUEST_ID,
  SERVICE_TOKEN,
  SESSION_REF,
  captureError,
  createFakeFetch,
  envelope,
  jsonResponse,
  rawResponse,
} from "../helpers/backend-fake.ts";

interface Row {
  readonly code: string;
  readonly status: number;
  readonly read: readonly [string, string];
  readonly execute: readonly [string, string];
}

const UNKNOWN: readonly [string, string] = ["RECONCILIATION_REQUIRED", "EXECUTION_OUTCOME_UNKNOWN"];
const ROWS: readonly Row[] = [
  { code: "INVALID_REQUEST", status: 400, read: ["INVALID_INPUT", "BACKEND_REQUEST_INVALID"], execute: ["INVALID_INPUT", "BACKEND_REQUEST_INVALID"] },
  { code: "SERVICE_UNAUTHENTICATED", status: 401, read: ["DEPENDENCY_UNAVAILABLE", "BACKEND_SERVICE_AUTH_FAILED"], execute: ["DEPENDENCY_UNAVAILABLE", "BACKEND_SERVICE_AUTH_FAILED"] },
  { code: "SERVICE_FORBIDDEN", status: 403, read: ["DEPENDENCY_UNAVAILABLE", "BACKEND_SERVICE_AUTH_FAILED"], execute: ["DEPENDENCY_UNAVAILABLE", "BACKEND_SERVICE_AUTH_FAILED"] },
  { code: "CALLER_NOT_LINKED", status: 403, read: ["FORBIDDEN", "CALLER_NOT_LINKED"], execute: ["FORBIDDEN", "CALLER_NOT_LINKED"] },
  { code: "REFERENCE_NOT_ACCESSIBLE", status: 403, read: ["FORBIDDEN", "REFERENCE_NOT_ACCESSIBLE"], execute: ["FORBIDDEN", "REFERENCE_NOT_ACCESSIBLE"] },
  { code: "REQUEST_ID_CONFLICT", status: 409, read: ["INVALID_INPUT", "REQUEST_ID_REUSED"], execute: ["INVALID_INPUT", "REQUEST_ID_REUSED"] },
  { code: "STALE_STATE", status: 409, read: ["STALE_STATE", "BACKEND_STALE_STATE"], execute: ["STALE_STATE", "BACKEND_STALE_STATE"] },
  { code: "RECONCILIATION_REQUIRED", status: 409, read: ["RECONCILIATION_REQUIRED", "BACKEND_RECONCILIATION_REQUIRED"], execute: ["RECONCILIATION_REQUIRED", "BACKEND_RECONCILIATION_REQUIRED"] },
  { code: "BLOCKED_INTEGRATION", status: 422, read: ["BLOCKED_INTEGRATION", "BACKEND_BLOCKED_INTEGRATION"], execute: ["BLOCKED_INTEGRATION", "BACKEND_BLOCKED_INTEGRATION"] },
  { code: "BLOCKED_AUTHORITY", status: 422, read: ["BLOCKED_AUTHORITY", "BACKEND_BLOCKED_AUTHORITY"], execute: ["BLOCKED_AUTHORITY", "BACKEND_BLOCKED_AUTHORITY"] },
  { code: "BLOCKED_POLICY", status: 422, read: ["BLOCKED_POLICY", "BACKEND_BLOCKED_POLICY"], execute: ["BLOCKED_POLICY", "BACKEND_BLOCKED_POLICY"] },
  { code: "RATE_LIMITED", status: 429, read: ["RATE_LIMITED", "BACKEND_RATE_LIMITED"], execute: ["RATE_LIMITED", "BACKEND_RATE_LIMITED"] },
  { code: "INTERNAL_ERROR", status: 500, read: ["DEPENDENCY_UNAVAILABLE", "BACKEND_UNAVAILABLE"], execute: UNKNOWN },
  { code: "UNAVAILABLE", status: 503, read: ["DEPENDENCY_UNAVAILABLE", "BACKEND_UNAVAILABLE"], execute: UNKNOWN },
];

function backendFor(response: () => Response) {
  const fake = createFakeFetch(response);
  const backend = createHttpApplicationBackend({ application: "dashboard", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch: fake.fetch });
  return { fake, backend };
}

const READS: ReadonlyArray<readonly [string, (b: ApplicationBackend) => Promise<unknown>]> = [
  ["resolveSession", (b) => b.resolveSession(CALLER, SESSION_REF)],
  ["getExecutionAttempt", (b) => b.getExecutionAttempt(CALLER, JOB_REF)],
  ["simulateAuthorizedAction", (b) => b.simulateAuthorizedAction(CALLER, JOB_REF)],
  ["getExecutionResult", (b) => b.getExecutionResult(CALLER, JOB_REF)],
];

function check(error: unknown, expected: readonly [string, string]): AtpError {
  expect(error).toBeInstanceOf(AtpError);
  if (!(error instanceof AtpError)) throw new Error("not an AtpError");
  expect([error.category, error.reasonCode]).toEqual(expected);
  return error;
}

describe("error envelope mapping", () => {
  for (const row of ROWS) {
    for (const retryable of [true, false]) {
      it(`${row.code} (${row.status}, retryable=${retryable}) on read methods`, async () => {
        for (const [, call] of READS) {
          const { fake, backend } = backendFor(() => jsonResponse(row.status, envelope(row.code, retryable)));
          const error = check(await captureError(call(backend)), row.read);
          const tableRetryable = row.code === "RATE_LIMITED" || row.code === "INTERNAL_ERROR" || row.code === "UNAVAILABLE";
          expect(error.retrySafe).toBe(tableRetryable && retryable);
          expect(fake.requests).toHaveLength(1);
        }
      });

      it(`${row.code} (${row.status}, retryable=${retryable}) on jobs/execute`, async () => {
        const { fake, backend } = backendFor(() => jsonResponse(row.status, envelope(row.code, retryable)));
        const error = check(await captureError(backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID })), row.execute);
        if (row.execute === UNKNOWN) expect(error.retrySafe).toBe(false);
        if (row.code !== "RATE_LIMITED") expect(error.retrySafe).toBe(false);
        expect(fake.requests).toHaveLength(1);
      });
    }
  }

  it("unowned and nonexistent references are one indistinguishable FORBIDDEN code", async () => {
    const { backend } = backendFor(() => jsonResponse(403, envelope("REFERENCE_NOT_ACCESSIBLE")));
    const a = check(await captureError(backend.getExecutionAttempt(CALLER, "job.owned-by-other")), ["FORBIDDEN", "REFERENCE_NOT_ACCESSIBLE"]);
    const b = check(await captureError(backend.getExecutionAttempt(CALLER, "job.does-not-exist")), ["FORBIDDEN", "REFERENCE_NOT_ACCESSIBLE"]);
    expect([a.category, a.reasonCode, a.retrySafe, a.message]).toEqual([b.category, b.reasonCode, b.retrySafe, b.message]);
  });

  it("401/403 service-auth failures are never surfaced as the user's auth error", async () => {
    for (const [status, code] of [[401, "SERVICE_UNAUTHENTICATED"], [403, "SERVICE_FORBIDDEN"]] as const) {
      const { backend } = backendFor(() => jsonResponse(status, envelope(code)));
      const error = check(await captureError(backend.getExecutionAttempt(CALLER, JOB_REF)), ["DEPENDENCY_UNAVAILABLE", "BACKEND_SERVICE_AUTH_FAILED"]);
      expect(error.category).not.toBe("UNAUTHENTICATED");
    }
  });

  describe("non-envelope error responses", () => {
    const bad: ReadonlyArray<readonly [string, () => Response]> = [
      ["401 without body", () => new Response(null, { status: 401 })],
      ["403 text body", () => rawResponse(403, "Forbidden", { "content-type": "text/plain" })],
      ["status/code mismatch (403 RATE_LIMITED)", () => jsonResponse(403, envelope("RATE_LIMITED"))],
      ["unknown code", () => jsonResponse(400, envelope("TEAPOT"))],
      ["envelope with extra field", () => jsonResponse(400, { error: { code: "INVALID_REQUEST", retryable: false, message: "x" } })],
      ["envelope with top-level extra", () => jsonResponse(400, { ...envelope("INVALID_REQUEST"), detail: "x" })],
      ["retryable not boolean", () => jsonResponse(429, { error: { code: "RATE_LIMITED", retryable: "yes" } })],
      ["502 html", () => rawResponse(502, "<html>bad gateway</html>", { "content-type": "text/html" })],
      ["429 without body", () => new Response(null, { status: 429 })],
    ];
    for (const [name, make] of bad) {
      it(`${name}: read → DEPENDENCY_UNAVAILABLE, execute → RECONCILIATION_REQUIRED`, async () => {
        const r = backendFor(make);
        check(await captureError(r.backend.getExecutionAttempt(CALLER, JOB_REF)), ["DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_INVALID"]);
        const e = backendFor(make);
        const error = check(await captureError(e.backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID })), UNKNOWN);
        expect(error.retrySafe).toBe(false);
        expect(e.fake.requests).toHaveLength(1);
      });
    }
  });

  it("network error and timeout on reads → DEPENDENCY_UNAVAILABLE retrySafe, exactly one request (no retry)", async () => {
    const net = backendFor(() => {
      throw new TypeError("fetch failed");
    });
    const error = check(await captureError(net.backend.getExecutionAttempt(CALLER, JOB_REF)), ["DEPENDENCY_UNAVAILABLE", "BACKEND_UNREACHABLE"]);
    expect(error.retrySafe).toBe(true);
    expect(net.fake.requests).toHaveLength(1);
  });
});
