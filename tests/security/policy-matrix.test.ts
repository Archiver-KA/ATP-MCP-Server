/**
 * Table-driven policy matrix through the real SDK server:
 * tool × scope set × gate state × backend availability × application.
 * Every denial asserts ZERO chain and backend calls.
 * NEGATIVE_TEST_MATRIX rows: AUTH-02, TEN-01, TEN-02, APP-01, APP-02, OPS-01, COM-01, MCP-03.
 */
import { describe, expect, it } from "vitest";
import { AtpError, REFERENCE_NOT_ACCESSIBLE } from "../../src/core/errors.ts";
import { APPLICATIONS, SCOPES } from "../../src/core/types.ts";
import type { Application } from "../../src/core/types.ts";
import { TOOL_NAMES, TOOL_POLICIES } from "../../src/policy/index.ts";
import type { ToolName } from "../../src/policy/index.ts";
import { TOOL_CATALOG } from "../../src/tools/catalog.ts";
import { toolJsonSchemas } from "../../src/tools/published.ts";
import {
  JOB_REF,
  VALID_ARGS,
  callOnce,
  caller,
  connect,
  createHarness,
  errorOf,
  structured,
  toolRequest,
} from "../helpers/tool-fakes.ts";
import type { Harness } from "../helpers/tool-fakes.ts";

const SCOPE_SETS: Record<string, readonly string[]> = {
  none: [],
  read: [SCOPES.read],
  preflight: [SCOPES.preflight],
  execute: [SCOPES.execute],
  all: [SCOPES.read, SCOPES.preflight, SCOPES.execute],
};

interface Expectation {
  readonly ok: boolean;
  readonly category?: string;
  readonly reasonCode?: string;
}

function expected(tool: ToolName, scopes: readonly string[], gateOpen: boolean, backendAvailable: boolean): Expectation {
  const policy = TOOL_POLICIES[tool];
  if (!scopes.includes(policy.requiredScope)) return { ok: false, category: "FORBIDDEN", reasonCode: "INSUFFICIENT_SCOPE" };
  if (policy.riskClass === "PREFLIGHT" && !gateOpen) return { ok: false, category: "BLOCKED_POLICY", reasonCode: "PREFLIGHT_DISABLED" };
  if (policy.riskClass === "EXECUTE" && !gateOpen) return { ok: false, category: "BLOCKED_POLICY", reasonCode: "EXECUTION_DISABLED" };
  if (policy.needsBackend && !backendAvailable) {
    return { ok: false, category: "BLOCKED_INTEGRATION", reasonCode: "BACKEND_NOT_CONFIGURED" };
  }
  return { ok: true };
}

function configure(harness: Harness, app: Application, gateOpen: boolean, backendAvailable: boolean): void {
  harness.gates.preflight[app] = gateOpen;
  harness.gates.execution[app] = gateOpen;
  harness[app].available = backendAvailable;
}

describe("policy matrix (tool × scopes × gate × backend × application)", () => {
  for (const tool of TOOL_NAMES) {
    for (const [scopeLabel, scopes] of Object.entries(SCOPE_SETS)) {
      for (const gateOpen of [false, true]) {
        for (const backendAvailable of [false, true]) {
          for (const app of APPLICATIONS) {
            const want = expected(tool, scopes, gateOpen, backendAvailable);
            const label = `${tool} scopes=${scopeLabel} gate=${gateOpen ? "on" : "off"} backend=${backendAvailable ? "up" : "blocked"} app=${app} → ${want.ok ? "ALLOW" : want.reasonCode}`;
            it(label, async () => {
              const harness = createHarness();
              configure(harness, app, gateOpen, backendAvailable);
              const other: Application = app === "sinera" ? "dashboard" : "sinera";
              const result = await callOnce(harness.deps, toolRequest(caller(app, scopes)), tool, VALID_ARGS[tool] ?? {});
              expect(harness[other].calls).toHaveLength(0);
              if (want.ok) {
                expect(result.isError).not.toBe(true);
                expect(["FOUND", "OBSERVED"]).toContain(structured(result)["status"]);
                if (TOOL_POLICIES[tool].needsBackend) expect(harness[app].calls.length).toBeGreaterThanOrEqual(1);
                else expect(harness[app].calls).toHaveLength(0);
              } else {
                expect(errorOf(result)).toMatchObject({ category: want.category, reasonCode: want.reasonCode, retrySafe: false });
                expect(harness.downstreamCalls()).toBe(0);
              }
              const audit = harness.audit.events.filter((e) => e.event === "tool_call");
              expect(audit).toHaveLength(1);
              expect(audit[0]?.decision).toBe(want.ok ? "ALLOW" : "DENY");
            });
          }
        }
      }
    }
  }
});

describe("NEGATIVE_TEST_MATRIX rows", () => {
  it("AUTH-02: a read-scoped token calling execute is rejected before any application access", async () => {
    const harness = createHarness();
    configure(harness, "sinera", true, true);
    const result = await callOnce(harness.deps, toolRequest(caller("sinera", [SCOPES.read])), "atp_request_authorized_execution", {
      jobRef: JOB_REF,
      requestId: "req-auth-02-0001",
    });
    expect(errorOf(result)).toMatchObject({ category: "FORBIDDEN", reasonCode: "INSUFFICIENT_SCOPE" });
    expect(harness.downstreamCalls()).toBe(0);
    expect(harness.gates.reads).toBe(0);
  });

  it("TEN-01: cross-tenant job lookup — backend FORBIDDEN passes through without detail", async () => {
    const harness = createHarness();
    harness.sinera.getExecutionAttemptBehaviour = async () => {
      throw new AtpError("FORBIDDEN", REFERENCE_NOT_ACCESSIBLE, { internalDetail: "job belongs to tenant t-999 owner 0xabc" });
    };
    const result = await callOnce(harness.deps, toolRequest(caller("sinera")), "atp_get_execution_attempt", { jobRef: JOB_REF });
    expect(errorOf(result)).toEqual({
      category: "FORBIDDEN",
      reasonCode: REFERENCE_NOT_ACCESSIBLE,
      retrySafe: false,
      correlationId: "corr-synthetic-0001",
    });
    expect(JSON.stringify(result)).not.toContain("t-999");
    expect(harness.sinera.calls).toHaveLength(1);
    expect(harness.chain.calls).toHaveLength(0);
  });

  it("TEN-01: a wrong-application client never reaches the other application's backend", async () => {
    for (const app of APPLICATIONS) {
      const harness = createHarness();
      configure(harness, "sinera", true, true);
      configure(harness, "dashboard", true, true);
      const other: Application = app === "sinera" ? "dashboard" : "sinera";
      for (const tool of TOOL_NAMES) {
        await callOnce(harness.deps, toolRequest(caller(app)), tool, VALID_ARGS[tool] ?? {});
      }
      expect(harness[other].calls).toHaveLength(0);
      expect(harness[app].calls.length).toBeGreaterThan(0);
      for (const call of harness[app].calls) {
        expect(call.caller).toEqual({ issuer: "https://issuer.invalid/", subject: `subject-${app}`, clientId: `client-${app}` });
      }
    }
  });

  it("TEN-02: forged Root/account/tenant/application fields are rejected by strictness with zero calls", async () => {
    const forged = [
      { rootAddress: `0x${"1".repeat(40)}` },
      { tenant: "other-tenant" },
      { tenantId: "t-2" },
      { application: "dashboard" },
      { account: "acct-2" },
      { clientId: "client-dashboard" },
      { subject: "someone-else" },
      { sessionId: `0x${"5".repeat(64)}` },
      { backend: "dashboard" },
    ];
    for (const tool of TOOL_NAMES) {
      for (const extra of forged) {
        const harness = createHarness();
        configure(harness, "sinera", true, true);
        configure(harness, "dashboard", true, true);
        const result = await callOnce(harness.deps, toolRequest(caller("sinera")), tool, { ...VALID_ARGS[tool], ...extra });
        expect(result.isError).toBe(true);
        expect(harness.downstreamCalls()).toBe(0);
      }
    }
  });

  it("APP-01: dashboard without an integration contract is BLOCKED_INTEGRATION for every backend tool", async () => {
    const harness = createHarness();
    configure(harness, "dashboard", true, false);
    for (const tool of TOOL_NAMES.filter((t) => TOOL_POLICIES[t].needsBackend)) {
      const result = await callOnce(harness.deps, toolRequest(caller("dashboard")), tool, VALID_ARGS[tool] ?? {});
      expect(errorOf(result)).toMatchObject({ category: "BLOCKED_INTEGRATION", reasonCode: "BACKEND_NOT_CONFIGURED" });
    }
    expect(harness.downstreamCalls()).toBe(0);
  });

  it("APP-01: a backend registered under the wrong application is refused", async () => {
    const harness = createHarness();
    const deps = { ...harness.deps, backends: { sinera: harness.dashboard, dashboard: harness.dashboard } };
    const result = await callOnce(deps, toolRequest(caller("sinera")), "atp_get_execution_attempt", { jobRef: JOB_REF });
    expect(errorOf(result)).toMatchObject({ category: "BLOCKED_INTEGRATION", reasonCode: "BACKEND_APPLICATION_MISMATCH" });
    expect(harness.downstreamCalls()).toBe(0);
  });

  it("APP-02: no tool, schema field or description offers signer /attempts, a URL or a credential", () => {
    for (const tool of TOOL_NAMES) {
      const text = JSON.stringify({ ...TOOL_CATALOG[tool], ...toolJsonSchemas(tool) });
      expect(text).not.toMatch(/\/attempts|leaseToken|serviceToken|https?:\/\/(?!json-schema\.org)/);
    }
  });

  it("OPS-01: with execution gates off, every write request is denied for every application and scope set", async () => {
    for (const app of APPLICATIONS) {
      for (const scopes of Object.values(SCOPE_SETS)) {
        const harness = createHarness();
        harness.gates.preflight[app] = true;
        const result = await callOnce(harness.deps, toolRequest(caller(app, scopes)), "atp_request_authorized_execution", {
          jobRef: JOB_REF,
          requestId: "req-ops-01-0001",
        });
        expect(result.isError).toBe(true);
        expect(["EXECUTION_DISABLED", "INSUFFICIENT_SCOPE"]).toContain(errorOf(result).reasonCode);
        expect(harness.downstreamCalls()).toBe(0);
      }
    }
  });

  it("COM-01: no argument can carry CAEM materialization flags or commercial terms", async () => {
    const extras = [
      { materializable: true },
      { MATERIALIZABLE: "true" },
      { terms: { payee: "x" } },
      { payee: `0x${"9".repeat(40)}` },
      { amount: "1000" },
      { calldata: "0xdeadbeef" },
      { signature: "0x00" },
      { leaseToken: "lease" },
      { action: "PAY" },
    ];
    for (const extra of extras) {
      const harness = createHarness();
      configure(harness, "sinera", true, true);
      const result = await callOnce(harness.deps, toolRequest(caller("sinera")), "atp_request_authorized_execution", {
        jobRef: JOB_REF,
        requestId: "req-com-01-0001",
        ...extra,
      });
      expect(result.isError).toBe(true);
      expect(harness.downstreamCalls()).toBe(0);
    }
  });

  it("MCP-03: unknown tool is a protocol error with no adapter call", async () => {
    const harness = createHarness();
    const { client, close } = await connect(harness.deps, toolRequest(caller("sinera")));
    try {
      for (const name of ["atp_send_raw_transaction", "execute_arbitrary", "sign_message", "fetch_url", "ATP_GET_ATOM"]) {
        await expect(client.callTool({ name, arguments: {} })).rejects.toThrow();
      }
    } finally {
      await close();
    }
    expect(harness.downstreamCalls()).toBe(0);
    expect(harness.limiter.calls).toHaveLength(0);
  });

  it("MCP-03: invalid Atom locator (other chain / other AtomCore) is refused before any chain call", async () => {
    for (const args of [
      { ...VALID_ARGS["atp_get_atom"], chainId: 56 },
      { ...VALID_ARGS["atp_get_atom"], atomCore: `0x${"f".repeat(40)}` },
    ]) {
      const harness = createHarness();
      const result = await callOnce(harness.deps, toolRequest(caller("sinera")), "atp_get_atom", args);
      expect(errorOf(result)).toMatchObject({ category: "UNSUPPORTED_DEPLOYMENT", retrySafe: false });
      expect(harness.downstreamCalls()).toBe(0);
    }
  });
});
