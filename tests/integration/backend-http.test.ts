import { describe, expect, it } from "vitest";
import { AtpError } from "../../src/core/errors.ts";
import type { ApplicationBackend } from "../../src/core/ports.ts";
import { createBlockedBackend, createHttpApplicationBackend, OPERATION_PATHS } from "../../src/adapters/app/index.ts";
import {
  BASE_URL,
  CALLER,
  HEX_A,
  HEX_B,
  JOB_REF,
  REQUEST_ID,
  SERVICE_TOKEN,
  SESSION_REF,
  captureError,
  createFakeFetch,
  jobBody,
  jsonResponse,
  preflightBody,
  rawResponse,
  sessionBody,
  streamingResponse,
} from "../helpers/backend-fake.ts";
import type { FakeHandler } from "../helpers/backend-fake.ts";

function setup(handler: FakeHandler, extra: { maxResponseBytes?: number } = {}) {
  const fake = createFakeFetch(handler);
  const backend = createHttpApplicationBackend({
    application: "sinera",
    baseUrl: BASE_URL,
    serviceToken: SERVICE_TOKEN,
    fetch: fake.fetch,
    timeoutMs: 2_000,
    ...extra,
  });
  return { fake, backend };
}

function expectAtp(error: unknown, category: string, reasonCode: string, retrySafe?: boolean): void {
  expect(error).toBeInstanceOf(AtpError);
  if (!(error instanceof AtpError)) return;
  expect(error.category).toBe(category);
  expect(error.reasonCode).toBe(reasonCode);
  if (retrySafe !== undefined) expect(error.retrySafe).toBe(retrySafe);
}

type Call = (b: ApplicationBackend) => Promise<unknown>;

describe("blocked backend", () => {
  for (const application of ["sinera", "dashboard"] as const) {
    it(`${application}: unavailable, every method BLOCKED_INTEGRATION, zero I/O`, async () => {
      const fake = createFakeFetch(() => jsonResponse(200, jobBody()));
      const original = globalThis.fetch;
      let globalCalls = 0;
      globalThis.fetch = (...args: Parameters<typeof fetch>) => {
        globalCalls += 1;
        return fake.fetch(...args);
      };
      try {
        const backend = createBlockedBackend(application);
        expect(backend.available).toBe(false);
        expect(backend.application).toBe(application);
        const reason = `${application.toUpperCase()}_BACKEND_CONTRACT_NOT_CONFIGURED`;
        const calls: Call[] = [
          (b) => b.resolveSession(CALLER, SESSION_REF),
          (b) => b.getExecutionAttempt(CALLER, JOB_REF),
          (b) => b.simulateAuthorizedAction(CALLER, JOB_REF),
          (b) => b.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID }),
          (b) => b.getExecutionResult(CALLER, JOB_REF),
        ];
        for (const call of calls) {
          expectAtp(await captureError(call(backend)), "BLOCKED_INTEGRATION", reason, false);
        }
      } finally {
        globalThis.fetch = original;
      }
      expect(globalCalls).toBe(0);
      expect(fake.requests).toHaveLength(0);
    });
  }

  it("rejects an unknown application", () => {
    // @ts-expect-error runtime guard for a value outside Application
    expect(() => createBlockedBackend("other")).toThrow(AtpError);
  });
});

describe("http backend happy path", () => {
  it("resolveSession posts the fixed path with caller + sessionRef and returns SessionBinding", async () => {
    const { fake, backend } = setup(() => jsonResponse(200, sessionBody()));
    expect(backend.available).toBe(true);
    const result = await backend.resolveSession(CALLER, SESSION_REF);
    expect(result).toEqual({ sessionRef: SESSION_REF, chainId: 97, sessionId: HEX_A });
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0];
    expect(req?.url).toBe(`${BASE_URL}${OPERATION_PATHS.resolveSession}`);
    expect(req?.method).toBe("POST");
    expect(req?.redirect).toBe("error");
    expect(JSON.parse(req?.body ?? "")).toEqual({ caller: CALLER, sessionRef: SESSION_REF });
  });

  it("getExecutionAttempt / getExecutionResult return JobObservation", async () => {
    const confirmed = jobBody({ kind: "CONFIRMED", upstreamCode: "PAID", atomId: HEX_A, transactionHash: HEX_B });
    const { fake, backend } = setup(() => jsonResponse(200, confirmed));
    expect(await backend.getExecutionAttempt(CALLER, JOB_REF)).toEqual(confirmed);
    expect(await backend.getExecutionResult(CALLER, JOB_REF)).toEqual(confirmed);
    expect(fake.requests.map((r) => r.url)).toEqual([
      `${BASE_URL}${OPERATION_PATHS.getExecutionAttempt}`,
      `${BASE_URL}${OPERATION_PATHS.getExecutionResult}`,
    ]);
    for (const r of fake.requests) expect(JSON.parse(r.body)).toEqual({ caller: CALLER, jobRef: JOB_REF });
  });

  it("simulateAuthorizedAction returns PreflightObservation", async () => {
    const { fake, backend } = setup(() => jsonResponse(200, preflightBody()));
    expect(await backend.simulateAuthorizedAction(CALLER, JOB_REF)).toEqual(preflightBody());
    expect(fake.requests[0]?.url).toBe(`${BASE_URL}${OPERATION_PATHS.simulateAuthorizedAction}`);
  });

  it("requestAuthorizedExecution posts caller + jobRef + requestId exactly once", async () => {
    const { fake, backend } = setup(() => jsonResponse(200, jobBody({ kind: "QUEUED", upstreamCode: "CLAIMED" })));
    const result = await backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID });
    expect(result.kind).toBe("QUEUED");
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toBe(`${BASE_URL}${OPERATION_PATHS.requestAuthorizedExecution}`);
    expect(JSON.parse(fake.requests[0]?.body ?? "")).toEqual({ caller: CALLER, jobRef: JOB_REF, requestId: REQUEST_ID });
  });

  it("accepts application/json; charset=utf-8", async () => {
    const { backend } = setup(() =>
      rawResponse(200, JSON.stringify(jobBody()), { "content-type": "application/json; charset=utf-8" }),
    );
    expect((await backend.getExecutionAttempt(CALLER, JOB_REF)).jobRef).toBe(JOB_REF);
  });

  it("sends only the three caller assertion fields even if a richer object is passed", async () => {
    const { fake, backend } = setup(() => jsonResponse(200, jobBody()));
    const rich = { ...CALLER, application: "sinera", scopes: new Set(["atp:execute"]), expiresAt: 1, token: "x" };
    await backend.getExecutionAttempt(rich, JOB_REF);
    expect(JSON.parse(fake.requests[0]?.body ?? "")).toEqual({ caller: CALLER, jobRef: JOB_REF });
  });
});

describe("strict response validation (read methods → DEPENDENCY_UNAVAILABLE)", () => {
  const cases: ReadonlyArray<readonly [string, () => Response, string]> = [
    ["extra field", () => jsonResponse(200, { ...jobBody(), leaseToken: "6f1c2a4e-8b7d-4c3e-9f10-1a2b3c4d5e6f" }), "BACKEND_RESPONSE_INVALID"],
    ["wrong kind enum", () => jsonResponse(200, jobBody({ kind: "FINALIZED" })), "BACKEND_RESPONSE_INVALID"],
    ["wrong action enum", () => jsonResponse(200, jobBody({ action: "RELEASE" })), "BACKEND_RESPONSE_INVALID"],
    ["uppercase hex", () => jsonResponse(200, jobBody({ atomId: HEX_A.toUpperCase().replace("0X", "0x") })), "BACKEND_RESPONSE_INVALID"],
    ["short hex", () => jsonResponse(200, jobBody({ transactionHash: "0x1234" })), "BACKEND_RESPONSE_INVALID"],
    ["CONFIRMED without tx hash", () => jsonResponse(200, jobBody({ kind: "CONFIRMED" })), "BACKEND_RESPONSE_INVALID"],
    ["bad upstreamCode", () => jsonResponse(200, jobBody({ upstreamCode: "paid; DROP" })), "BACKEND_RESPONSE_INVALID"],
    ["bad observedAt", () => jsonResponse(200, jobBody({ observedAt: "yesterday" })), "BACKEND_RESPONSE_INVALID"],
    ["impossible date", () => jsonResponse(200, jobBody({ observedAt: "2026-13-45T99:00:00Z" })), "BACKEND_RESPONSE_INVALID"],
    ["missing field", () => { const b = jobBody(); delete b.atomId; return jsonResponse(200, b); }, "BACKEND_RESPONSE_INVALID"],
    ["array body", () => jsonResponse(200, [jobBody()]), "BACKEND_RESPONSE_INVALID"],
    ["non-JSON body", () => rawResponse(200, "<html>ok</html>", { "content-type": "application/json" }), "BACKEND_RESPONSE_INVALID"],
    ["wrong content-type", () => rawResponse(200, JSON.stringify(jobBody()), { "content-type": "text/plain" }), "BACKEND_RESPONSE_INVALID"],
    ["missing content-type", () => new Response(new TextEncoder().encode(JSON.stringify(jobBody())), { status: 200 }), "BACKEND_RESPONSE_INVALID"],
    ["json-like content-type", () => rawResponse(200, JSON.stringify(jobBody()), { "content-type": "application/json-seq" }), "BACKEND_RESPONSE_INVALID"],
    ["201 instead of 200", () => jsonResponse(201, jobBody()), "BACKEND_RESPONSE_INVALID"],
    ["invalid UTF-8", () => new Response(new Uint8Array([0x7b, 0xff, 0x7d]), { status: 200, headers: { "content-type": "application/json" } }), "BACKEND_RESPONSE_INVALID"],
    ["mismatched jobRef", () => jsonResponse(200, jobBody({ jobRef: "job.other" })), "BACKEND_REFERENCE_MISMATCH"],
  ];
  for (const [name, make, reason] of cases) {
    it(name, async () => {
      const { fake, backend } = setup(make);
      expectAtp(await captureError(backend.getExecutionAttempt(CALLER, JOB_REF)), "DEPENDENCY_UNAVAILABLE", reason);
      expect(fake.requests).toHaveLength(1);
    });
  }

  it("mismatched jobRef is not retry-safe (confused-deputy signal)", async () => {
    const { backend } = setup(() => jsonResponse(200, jobBody({ jobRef: "job.other" })));
    expectAtp(await captureError(backend.getExecutionResult(CALLER, JOB_REF)), "DEPENDENCY_UNAVAILABLE", "BACKEND_REFERENCE_MISMATCH", false);
  });

  it("mismatched sessionRef / bad sessionId / chainId", async () => {
    for (const body of [sessionBody({ sessionRef: "sess:other" }), sessionBody({ sessionId: "0xabc" }), sessionBody({ chainId: 0 }), sessionBody({ chainId: 97.5 }), sessionBody({ chainId: "97" })]) {
      const { backend } = setup(() => jsonResponse(200, body));
      expect(await captureError(backend.resolveSession(CALLER, SESSION_REF))).toBeInstanceOf(AtpError);
    }
  });

  it("preflight: wouldSucceed with a failed check, no checks, or unknown check field is rejected", async () => {
    const bodies = [
      preflightBody({ checks: [{ name: "SESSION_ACTIVE", passed: false, code: "REVOKED" }] }),
      preflightBody({ checks: [] }),
      preflightBody({ checks: [{ name: "SESSION_ACTIVE", passed: true, code: "OK_SESSION", calldata: "0x00" }] }),
      preflightBody({ checks: Array.from({ length: 33 }, () => ({ name: "SESSION_ACTIVE", passed: true, code: "OK_SESSION" })) }),
    ];
    for (const body of bodies) {
      const { backend } = setup(() => jsonResponse(200, body));
      expectAtp(await captureError(backend.simulateAuthorizedAction(CALLER, JOB_REF)), "DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_INVALID");
    }
    const { backend } = setup(() => jsonResponse(200, preflightBody({ wouldSucceed: false, checks: [] })));
    expect((await backend.simulateAuthorizedAction(CALLER, JOB_REF)).wouldSucceed).toBe(false);
  });

  it("oversized body (declared content-length) is rejected", async () => {
    const { backend } = setup(
      () => rawResponse(200, JSON.stringify(jobBody()), { "content-type": "application/json", "content-length": "999999" }),
      { maxResponseBytes: 1024 },
    );
    expectAtp(await captureError(backend.getExecutionAttempt(CALLER, JOB_REF)), "DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_INVALID");
  });

  it("oversized streamed body is cut off while streaming", async () => {
    const stream = streamingResponse(10 * 1024 * 1024, 512);
    const { backend } = setup(() => stream.response, { maxResponseBytes: 1024 });
    expectAtp(await captureError(backend.getExecutionAttempt(CALLER, JOB_REF)), "DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_INVALID");
    expect(stream.pulled()).toBeLessThan(8 * 1024);
  });
});

describe("invalid references are rejected before any I/O", () => {
  const badRefs = ["", "a".repeat(129), "job/1", "job 1", "job..1", ".job", "job.", "https://evil.test", "user@evil.test", "job%2f1", "job\r\nx-injected: 1", "jöb", "../admin", "job?x=1", "job#f"];
  for (const ref of badRefs) {
    it(`rejects ${JSON.stringify(ref).slice(0, 40)}`, async () => {
      const { fake, backend } = setup(() => jsonResponse(200, jobBody()));
      expectAtp(await captureError(backend.getExecutionAttempt(CALLER, ref)), "INVALID_INPUT", "JOB_REF_INVALID");
      expectAtp(await captureError(backend.simulateAuthorizedAction(CALLER, ref)), "INVALID_INPUT", "JOB_REF_INVALID");
      expectAtp(await captureError(backend.getExecutionResult(CALLER, ref)), "INVALID_INPUT", "JOB_REF_INVALID");
      expectAtp(await captureError(backend.requestAuthorizedExecution(CALLER, { jobRef: ref, requestId: REQUEST_ID })), "INVALID_INPUT", "JOB_REF_INVALID");
      expectAtp(await captureError(backend.resolveSession(CALLER, ref)), "INVALID_INPUT", "SESSION_REF_INVALID");
      expect(fake.requests).toHaveLength(0);
    });
  }

  it("rejects malformed requestIds and caller assertions with zero requests", async () => {
    const { fake, backend } = setup(() => jsonResponse(200, jobBody()));
    for (const requestId of ["short", "x".repeat(129), "id with space", "id/../x", "id\nx"]) {
      expectAtp(await captureError(backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId })), "INVALID_INPUT", "REQUEST_ID_INVALID");
    }
    for (const caller of [{ ...CALLER, subject: "" }, { ...CALLER, issuer: "a b" }, { ...CALLER, clientId: "x\r\ny" }]) {
      expectAtp(await captureError(backend.getExecutionAttempt(caller, JOB_REF)), "DEPENDENCY_UNAVAILABLE", "CALLER_ASSERTION_INVALID");
      expectAtp(await captureError(backend.requestAuthorizedExecution(caller, { jobRef: JOB_REF, requestId: REQUEST_ID })), "DEPENDENCY_UNAVAILABLE", "CALLER_ASSERTION_INVALID");
    }
    expect(fake.requests).toHaveLength(0);
  });

  it("a caller signal aborted before the call sends nothing", async () => {
    const { fake, backend } = setup(() => jsonResponse(200, jobBody()));
    const controller = new AbortController();
    controller.abort();
    expectAtp(await captureError(backend.getExecutionAttempt(CALLER, JOB_REF, { signal: controller.signal })), "DEPENDENCY_UNAVAILABLE", "BACKEND_REQUEST_ABORTED", true);
    expectAtp(
      await captureError(backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID }, { signal: controller.signal })),
      "DEPENDENCY_UNAVAILABLE",
      "EXECUTION_NOT_SENT",
      false,
    );
    expect(fake.requests).toHaveLength(0);
  });
});
