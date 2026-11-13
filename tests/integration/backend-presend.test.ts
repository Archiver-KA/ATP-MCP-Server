/**
 * F1b: "provably not sent" is not "outcome unknown".
 *
 * PRE_SEND_REASON_CODES (src/core/errors.ts) may be used by the HTTP adapter
 * ONLY on paths where fetch was never invoked; the tool layer
 * (mapExecuteFailure) passes those through with their real category and
 * retrySafe: false. Conversely, no failure after fetch was invoked ever
 * carries a pre-send code, and every such failure that is not a well-formed
 * definitive backend rejection still maps to RECONCILIATION_REQUIRED.
 */
import { describe, expect, it } from "vitest";
import { AtpError, PRE_SEND_REASON_CODES, isPreSendFailure } from "../../src/core/errors.ts";
import type { CallerAssertion } from "../../src/core/types.ts";
import { BACKEND_ERROR_CODES, BACKEND_ERROR_TABLE } from "../../src/adapters/app/contract.ts";
import { createHttpApplicationBackend } from "../../src/adapters/app/index.ts";
import { mapExecuteFailure } from "../../src/tools/handlers.ts";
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
  withFinalUrl,
} from "../helpers/backend-fake.ts";
import type { FakeHandler } from "../helpers/backend-fake.ts";

function setup(handler: FakeHandler, timeoutMs = 2_000) {
  const fake = createFakeFetch(handler);
  const backend = createHttpApplicationBackend({ application: "sinera", baseUrl: BASE_URL, serviceToken: SERVICE_TOKEN, fetch: fake.fetch, timeoutMs, maxResponseBytes: 1024 });
  return { fake, backend };
}

const preSendCodes: ReadonlySet<string> = new Set(PRE_SEND_REASON_CODES);

interface PreSendScenario {
  readonly name: string;
  readonly caller?: CallerAssertion;
  readonly request?: { jobRef: string; requestId: string };
  readonly aborted?: boolean;
}

const PRE_SEND_SCENARIOS: readonly PreSendScenario[] = [
  { name: "caller signal already aborted", aborted: true },
  { name: "empty subject", caller: { ...CALLER, subject: "" } },
  { name: "subject with an inner space", caller: { ...CALLER, subject: "user 42" } },
  { name: "issuer with a space", caller: { ...CALLER, issuer: "a b" } },
  { name: "client id with CRLF", caller: { ...CALLER, clientId: "x\r\ny" } },
  { name: "invalid jobRef", request: { jobRef: "../x", requestId: REQUEST_ID } },
  { name: "invalid requestId", request: { jobRef: JOB_REF, requestId: "short" } },
];

describe("pre-send failures on jobs/execute", () => {
  const seen = new Set<string>();
  for (const scenario of PRE_SEND_SCENARIOS) {
    it(`${scenario.name}: a pre-send code, fetch never invoked, passed through by the tool layer`, async () => {
      const { fake, backend } = setup(() => jsonResponse(200, jobBody()));
      const controller = new AbortController();
      if (scenario.aborted === true) controller.abort();
      const error = await captureError(
        backend.requestAuthorizedExecution(scenario.caller ?? CALLER, scenario.request ?? { jobRef: JOB_REF, requestId: REQUEST_ID }, { signal: controller.signal }),
      );
      expect(fake.requests).toHaveLength(0);
      expect(error).toBeInstanceOf(AtpError);
      if (!(error instanceof AtpError)) return;
      expect(preSendCodes.has(error.reasonCode), error.reasonCode).toBe(true);
      expect(isPreSendFailure(error)).toBe(true);
      expect(error.retrySafe).toBe(false);
      seen.add(error.reasonCode);
      const mapped = mapExecuteFailure(error);
      expect(mapped.category).toBe(error.category);
      expect(mapped.reasonCode).toBe(error.reasonCode);
      expect(mapped.retrySafe).toBe(false);
      expect(mapped.category).not.toBe("RECONCILIATION_REQUIRED");
    });
  }

  it("every pre-send reason code is exercised by a zero-fetch scenario above", () => {
    expect([...seen].sort()).toEqual([...PRE_SEND_REASON_CODES].sort());
  });

  it("no backend envelope can be mapped to a pre-send reason code", () => {
    for (const code of BACKEND_ERROR_CODES) expect(preSendCodes.has(BACKEND_ERROR_TABLE[code].reason), code).toBe(false);
  });

  it("a pre-send code claiming retrySafe is still reported not retry-safe on the execute path", () => {
    const mapped = mapExecuteFailure(new AtpError("DEPENDENCY_UNAVAILABLE", "EXECUTION_NOT_SENT", { retrySafe: true }));
    expect(mapped).toMatchObject({ category: "DEPENDENCY_UNAVAILABLE", reasonCode: "EXECUTION_NOT_SENT", retrySafe: false });
  });

  it("an unknown non-AtpError and any other DEPENDENCY_UNAVAILABLE stay RECONCILIATION_REQUIRED", () => {
    for (const thrown of [new Error("EXECUTION_NOT_SENT"), "EXECUTION_NOT_SENT", undefined, new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_TIMEOUT", { retrySafe: true })]) {
      expect(mapExecuteFailure(thrown)).toMatchObject({ category: "RECONCILIATION_REQUIRED", reasonCode: "EXECUTION_OUTCOME_UNKNOWN", retrySafe: false });
    }
  });
});

describe("failures after fetch was invoked on jobs/execute", () => {
  const definitive = new Set(
    BACKEND_ERROR_CODES.filter((code) => !BACKEND_ERROR_TABLE[code].executeOutcomeUnknown && BACKEND_ERROR_TABLE[code].category !== "DEPENDENCY_UNAVAILABLE"),
  );
  const scenarios: ReadonlyArray<{ name: string; handler: FakeHandler; timeoutMs?: number; definitive?: boolean }> = [
    { name: "network error", handler: () => Promise.reject(new TypeError("fetch failed")) },
    { name: "timeout", handler: hangUntilAborted, timeoutMs: 30 },
    { name: "redirect", handler: () => rawResponse(302, "", { location: "https://elsewhere.test/" }) },
    { name: "foreign origin", handler: () => withFinalUrl(jsonResponse(200, jobBody()), "https://evil.test/v1/jobs/execute", true) },
    { name: "non-JSON body", handler: () => rawResponse(200, "<html>", { "content-type": "text/html" }) },
    { name: "schema violation", handler: () => jsonResponse(200, { ...jobBody(), leaseToken: "x" }) },
    { name: "jobRef mismatch", handler: () => jsonResponse(200, jobBody({ jobRef: "job.other" })) },
    ...BACKEND_ERROR_CODES.map((code) => ({
      name: `envelope ${code}`,
      handler: () => jsonResponse(BACKEND_ERROR_TABLE[code].status, envelope(code)),
      definitive: definitive.has(code),
    })),
  ];
  for (const scenario of scenarios) {
    it(`${scenario.name}: fetch invoked, never a pre-send code${scenario.definitive === true ? " (definitive rejection keeps its category)" : ", RECONCILIATION_REQUIRED"}`, async () => {
      const { fake, backend } = setup(scenario.handler, scenario.timeoutMs);
      const error = await captureError(backend.requestAuthorizedExecution(CALLER, { jobRef: JOB_REF, requestId: REQUEST_ID }));
      expect(fake.requests).toHaveLength(1);
      expect(error).toBeInstanceOf(AtpError);
      if (!(error instanceof AtpError)) return;
      expect(preSendCodes.has(error.reasonCode), error.reasonCode).toBe(false);
      expect(isPreSendFailure(error)).toBe(false);
      const mapped = mapExecuteFailure(error);
      expect(mapped.retrySafe).toBe(false);
      if (scenario.definitive === true) expect(mapped.category).toBe(error.category);
      else expect(mapped.category).toBe("RECONCILIATION_REQUIRED");
    });
  }
});
