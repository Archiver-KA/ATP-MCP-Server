import { describe, expect, it } from "vitest";
import { AtpError } from "../../src/core/errors.ts";
import { SCOPES } from "../../src/core/types.ts";
import type { Application } from "../../src/core/types.ts";
import {
  RISK_CLASSES,
  SCOPE_BY_RISK_CLASS,
  TOOL_NAMES,
  TOOL_POLICIES,
  assertAtomLocatorPinned,
  assertSessionChainPinned,
  authorizeToolCall,
  sameHexAddress,
} from "../../src/policy/index.ts";
import type { ToolName } from "../../src/policy/index.ts";
import { TOOL_IMPLEMENTATIONS } from "../../src/tools/handlers.ts";
import { TOOL_SCHEMAS } from "../../src/tools/schemas.ts";
import { TOOL_CATALOG } from "../../src/tools/catalog.ts";
import { ATOM_ID, FAKE_PIN, SwitchGates, caller } from "../helpers/tool-fakes.ts";

function denial(fn: () => unknown): { category: string; reasonCode: string } {
  try {
    fn();
  } catch (e) {
    if (e instanceof AtpError) return { category: e.category, reasonCode: e.reasonCode };
    throw e;
  }
  throw new Error("expected denial");
}

function openGates(): SwitchGates {
  const g = new SwitchGates();
  g.preflight = { sinera: true, dashboard: true };
  g.execution = { sinera: true, dashboard: true };
  return g;
}

describe("TOOL_POLICIES table", () => {
  it("has one row per tool and every registration table is keyed by the same names", () => {
    const names = [...TOOL_NAMES].sort();
    expect(Object.keys(TOOL_POLICIES).sort()).toEqual(names);
    expect(Object.keys(TOOL_IMPLEMENTATIONS).sort()).toEqual(names);
    expect(Object.keys(TOOL_SCHEMAS).sort()).toEqual(names);
    expect(Object.keys(TOOL_CATALOG).sort()).toEqual(names);
  });

  it("rows are internally consistent", () => {
    for (const name of TOOL_NAMES) {
      const row = TOOL_POLICIES[name];
      expect(RISK_CLASSES).toContain(row.riskClass);
      expect(row.requiredScope).toBe(SCOPE_BY_RISK_CLASS[row.riskClass]);
      expect(Number.isInteger(row.rateCost) && row.rateCost >= 1).toBe(true);
      expect(typeof row.needsBackend).toBe("boolean");
    }
  });

  it("fixes the risk class and backend need of each tool", () => {
    const summary = Object.fromEntries(TOOL_NAMES.map((n) => [n, [TOOL_POLICIES[n].riskClass, TOOL_POLICIES[n].needsBackend]]));
    expect(summary).toEqual({
      atp_get_atom: ["READ", false],
      atp_get_delegation_session: ["READ", true],
      atp_get_execution_attempt: ["READ", true],
      atp_simulate_authorized_action: ["PREFLIGHT", true],
      atp_request_authorized_execution: ["EXECUTE", true],
      atp_get_execution_result: ["READ", true],
    });
  });
});

describe("authorizeToolCall", () => {
  const scopeSets: readonly (readonly string[])[] = [
    [],
    [SCOPES.read],
    [SCOPES.preflight],
    [SCOPES.execute],
    [SCOPES.read, SCOPES.preflight],
    [SCOPES.read, SCOPES.preflight, SCOPES.execute],
  ];

  for (const tool of TOOL_NAMES) {
    for (const scopes of scopeSets) {
      it(`${tool} with [${scopes.join(" ")}] requires exactly ${TOOL_POLICIES[tool].requiredScope}`, () => {
        const who = caller("sinera", scopes);
        if (scopes.includes(TOOL_POLICIES[tool].requiredScope)) {
          expect(authorizeToolCall({ tool, caller: who, gates: openGates() })).toBe(TOOL_POLICIES[tool]);
        } else {
          expect(denial(() => authorizeToolCall({ tool, caller: who, gates: openGates() }))).toEqual({
            category: "FORBIDDEN",
            reasonCode: "INSUFFICIENT_SCOPE",
          });
        }
      });
    }
  }

  it("uses exact string match: no prefix, wildcard, case or whitespace variants", () => {
    for (const scope of ["atp:*", "atp", "atp:", "ATP:READ", "atp:read ", " atp:read", "atp:reader", "atp:read:all", "*", "atp:admin"]) {
      for (const tool of TOOL_NAMES) {
        expect(denial(() => authorizeToolCall({ tool, caller: caller("sinera", [scope]), gates: openGates() })).reasonCode).toBe(
          "INSUFFICIENT_SCOPE",
        );
      }
    }
  });

  it("execute does not imply read/preflight and vice versa", () => {
    const exec = caller("sinera", [SCOPES.execute]);
    expect(denial(() => authorizeToolCall({ tool: "atp_get_atom", caller: exec, gates: openGates() })).reasonCode).toBe("INSUFFICIENT_SCOPE");
    expect(
      denial(() => authorizeToolCall({ tool: "atp_simulate_authorized_action", caller: exec, gates: openGates() })).reasonCode,
    ).toBe("INSUFFICIENT_SCOPE");
    const readPre = caller("sinera", [SCOPES.read, SCOPES.preflight]);
    expect(
      denial(() => authorizeToolCall({ tool: "atp_request_authorized_execution", caller: readPre, gates: openGates() })).reasonCode,
    ).toBe("INSUFFICIENT_SCOPE");
  });

  it("gates are per application and deny by default", () => {
    for (const app of ["sinera", "dashboard"] as const satisfies readonly Application[]) {
      const gates = new SwitchGates();
      const who = caller(app);
      expect(denial(() => authorizeToolCall({ tool: "atp_simulate_authorized_action", caller: who, gates }))).toEqual({
        category: "BLOCKED_POLICY",
        reasonCode: "PREFLIGHT_DISABLED",
      });
      expect(denial(() => authorizeToolCall({ tool: "atp_request_authorized_execution", caller: who, gates }))).toEqual({
        category: "BLOCKED_POLICY",
        reasonCode: "EXECUTION_DISABLED",
      });
      const other: Application = app === "sinera" ? "dashboard" : "sinera";
      gates.preflight[other] = true;
      gates.execution[other] = true;
      expect(denial(() => authorizeToolCall({ tool: "atp_request_authorized_execution", caller: who, gates })).reasonCode).toBe(
        "EXECUTION_DISABLED",
      );
      // The preflight gate does not open execution and vice versa.
      gates.preflight[app] = true;
      expect(denial(() => authorizeToolCall({ tool: "atp_request_authorized_execution", caller: who, gates })).reasonCode).toBe(
        "EXECUTION_DISABLED",
      );
      gates.preflight[app] = false;
      gates.execution[app] = true;
      expect(denial(() => authorizeToolCall({ tool: "atp_simulate_authorized_action", caller: who, gates })).reasonCode).toBe(
        "PREFLIGHT_DISABLED",
      );
    }
  });

  it("a gate that throws or returns a non-boolean denies", () => {
    const who = caller("sinera");
    const throwing = {
      preflightEnabled: (): boolean => {
        throw new Error("gate store down");
      },
      executionEnabled: (): boolean => {
        throw new Error("gate store down");
      },
    };
    expect(denial(() => authorizeToolCall({ tool: "atp_request_authorized_execution", caller: who, gates: throwing })).reasonCode).toBe(
      "EXECUTION_DISABLED",
    );
    const truthy = { preflightEnabled: () => Boolean("yes") && (1 as unknown as boolean), executionEnabled: () => false };
    expect(denial(() => authorizeToolCall({ tool: "atp_simulate_authorized_action", caller: who, gates: truthy })).reasonCode).toBe(
      "PREFLIGHT_DISABLED",
    );
  });

  it("checks scope before the gate (no gate read for an under-scoped caller)", () => {
    const gates = openGates();
    denial(() => authorizeToolCall({ tool: "atp_request_authorized_execution", caller: caller("sinera", [SCOPES.read]), gates }));
    expect(gates.reads).toBe(0);
  });

  it("rejects an unknown tool name and an unknown application", () => {
    expect(
      denial(() => authorizeToolCall({ tool: "atp_send_raw_transaction" as ToolName, caller: caller("sinera"), gates: openGates() })),
    ).toEqual({ category: "FORBIDDEN", reasonCode: "UNKNOWN_TOOL" });
    const forged = { ...caller("sinera"), application: "admin" as Application };
    expect(denial(() => authorizeToolCall({ tool: "atp_get_atom", caller: forged, gates: openGates() }))).toEqual({
      category: "FORBIDDEN",
      reasonCode: "UNKNOWN_APPLICATION",
    });
  });
});

describe("deployment locator policy", () => {
  it("accepts the pinned chain and AtomCore (case-insensitive compare)", () => {
    expect(() => assertAtomLocatorPinned({ chainId: 97, atomCore: FAKE_PIN.atomCore, atomId: ATOM_ID }, FAKE_PIN)).not.toThrow();
    const checksumPin = { ...FAKE_PIN, atomCore: `0x${"E".repeat(40)}` as const };
    expect(() => assertAtomLocatorPinned({ chainId: 97, atomCore: FAKE_PIN.atomCore, atomId: ATOM_ID }, checksumPin)).not.toThrow();
  });

  it("refuses another chain or AtomCore with UNSUPPORTED_DEPLOYMENT", () => {
    expect(denial(() => assertAtomLocatorPinned({ chainId: 56, atomCore: FAKE_PIN.atomCore, atomId: ATOM_ID }, FAKE_PIN))).toEqual({
      category: "UNSUPPORTED_DEPLOYMENT",
      reasonCode: "CHAIN_NOT_PINNED",
    });
    expect(denial(() => assertAtomLocatorPinned({ chainId: 97, atomCore: `0x${"f".repeat(40)}`, atomId: ATOM_ID }, FAKE_PIN))).toEqual({
      category: "UNSUPPORTED_DEPLOYMENT",
      reasonCode: "ATOM_CORE_NOT_PINNED",
    });
    expect(denial(() => assertAtomLocatorPinned({ chainId: 97.5, atomCore: FAKE_PIN.atomCore, atomId: ATOM_ID }, FAKE_PIN)).category).toBe(
      "UNSUPPORTED_DEPLOYMENT",
    );
    expect(denial(() => assertSessionChainPinned(56, FAKE_PIN)).reasonCode).toBe("SESSION_CHAIN_NOT_PINNED");
  });

  it("sameHexAddress refuses non-address strings", () => {
    expect(sameHexAddress("0xabc", "0xabc")).toBe(false);
    expect(sameHexAddress(FAKE_PIN.atomCore, ` ${FAKE_PIN.atomCore}`)).toBe(false);
  });
});
