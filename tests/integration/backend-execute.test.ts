/**
 * jobs/execute ambiguity matrix: once fetch has been invoked, every failure is
 * RECONCILIATION_REQUIRED (never "no effect"), retrySafe false, and exactly
 * ONE outbound request is made (no automatic retry).
 */
import { describe, expect, it } from "vitest";
import { AtpError } from "../../src/core/errors.ts";
import { createHttpApplicationBackend } from "../../src/adapters/app/index.ts";
import {
  BASE_URL,
  CALLER,
  JOB_REF,
  REQUEST_ID,
  SERVICE_TOKEN,
  captureError,
  createFakeFetch,
  envelope,
  hangUntilAborted,
  jobBody,
  jsonResponse,
  rawResponse,
  streamingResponse,
  withFinalUrl,
} from "../helpers/backend-fake.ts";
import type { FakeHandler } from "../helpers/backend-fake.ts";

function setup(handler: FakeHandler, timeoutMs = 2_000) {
  const fake = createFakeFetch(handler);
  const backend = createHttpApplicationBackend({
    application: "sinera",
    baseUrl: BASE_URL,
    serviceToken: SERVICE_TOKEN,
    fetch: fake.fetch,
    timeoutMs,
    maxResponseBytes: 1024,
  });
  return { fake, backend };
}

function expectUnknownOutcome(error: unknown): void {
  expect(error).toBeInstanceOf(AtpError);
  if (!(error instanceof AtpError)) return;
  expect(error.category).toBe("RECONCILIATION_REQUIRED");
  expect(error.reasonCode).toBe("EXECUTION_OUTCOME_UNKNOWN");
  expect(error.retrySafe).toBe(false);
}

const execute = { jobRef: JOB_REF, requestId: REQUEST_ID };

describe("jobs/execute ambiguity matrix", () => {
  it("timeout (no response) → RECONCILIATION_REQUIRED, one request", async () => {
    const { fake, backend } = setup(hangUntilAborted, 30);
    expectUnknownOutcome(await captureError(backend.requestAuthorizedExecution(CALLER, execute)));
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.signal?.aborted).toBe(true);
  });

  it("timeout while the body is still streaming → RECONCILIATION_REQUIRED", async () => {
    const { fake, backend } = setup(
      () =>
        new Response(new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      30,
    );
    // Body never completes; our timer aborts the exchange. (The fake stream ignores the signal, so cancel via timeout.)
    const result = await Promise.race([
      captureError(backend.requestAuthorizedExecution(CALLER, execute)),
      new Promise((resolve) => setTimeout(() => resolve("hung"), 1_000)),
    ]);
    expect(result).not.toBe("hung");
    expectUnknownOutcome(result);
    expect(fake.requests).toHaveLength(1);
  });

  it("caller abort mid-flight → RECONCILIATION_REQUIRED, one request", async () => {
    const controller = new AbortController();
    const { fake, backend } = setup((req) => {
      setTimeout(() => controller.abort(), 5);
      return hangUntilAborted(req);
    });
    expectUnknownOutcome(await captureError(backend.requestAuthorizedExecution(CALLER, execute, { signal: controller.signal })));
    expect(fake.requests).toHaveLength(1);
  });

  const matrix: ReadonlyArray<readonly [string, FakeHandler]> = [
    ["network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["connection reset (sync throw)", () => {
      throw new Error("ECONNRESET");
    }],
    ["500 with valid envelope", () => jsonResponse(500, envelope("INTERNAL_ERROR", true))],
    ["503 with valid envelope", () => jsonResponse(503, envelope("UNAVAILABLE", true))],
    ["502 without envelope", () => new Response(null, { status: 502 })],
    ["504 gateway timeout", () => rawResponse(504, "timeout", { "content-type": "text/plain" })],
    ["garbage body", () => rawResponse(200, "\u0000garbage{", { "content-type": "application/json" })],
    ["schema-invalid body", () => jsonResponse(200, { ok: true })],
    ["unknown field (signature)", () => jsonResponse(200, { ...jobBody(), signature: "0x00" })],
    ["oversized body", () => streamingResponse(1_000_000, 512).response],
    ["wrong content-type", () => rawResponse(200, JSON.stringify(jobBody()), { "content-type": "text/html" })],
    ["redirect status", () => new Response(null, { status: 307, headers: { location: "https://evil.example/x" } })],
    ["followed redirect to foreign origin", () => withFinalUrl(jsonResponse(200, jobBody()), "https://evil.example/atp-mcp/v1/jobs/execute", true)],
    ["mismatched jobRef echo", () => jsonResponse(200, jobBody({ jobRef: "job.someone-else" }))],
    ["empty 200", () => new Response(null, { status: 200, headers: { "content-type": "application/json" } })],
  ];
  for (const [name, handler] of matrix) {
    it(`${name} → RECONCILIATION_REQUIRED, exactly one request`, async () => {
      const { fake, backend } = setup(handler);
      expectUnknownOutcome(await captureError(backend.requestAuthorizedExecution(CALLER, execute)));
      expect(fake.requests).toHaveLength(1);
    });
  }

  it("a well-formed explicit 4xx rejection is not reconciliation", async () => {
    const { fake, backend } = setup(() => jsonResponse(409, envelope("REQUEST_ID_CONFLICT")));
    const error = await captureError(backend.requestAuthorizedExecution(CALLER, execute));
    expect(error).toBeInstanceOf(AtpError);
    if (error instanceof AtpError) expect([error.category, error.reasonCode]).toEqual(["INVALID_INPUT", "REQUEST_ID_REUSED"]);
    expect(fake.requests).toHaveLength(1);
  });

  it("repeated execute calls are passed through as-is (MCP never deduplicates or retries on its own)", async () => {
    const observation = jobBody({ kind: "SUBMITTED", upstreamCode: "SUBMITTED" });
    const { fake, backend } = setup(() => jsonResponse(200, observation));
    const a = await backend.requestAuthorizedExecution(CALLER, execute);
    const b = await backend.requestAuthorizedExecution(CALLER, execute);
    expect(a).toEqual(b);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[0]?.body).toBe(fake.requests[1]?.body);
  });

  it("execute answering kind RECONCILIATION_REQUIRED is returned as an observation", async () => {
    const { backend } = setup(() => jsonResponse(200, jobBody({ kind: "RECONCILIATION_REQUIRED", upstreamCode: "AMBIGUOUS" })));
    const result = await backend.requestAuthorizedExecution(CALLER, execute);
    expect(result.kind).toBe("RECONCILIATION_REQUIRED");
  });
});
