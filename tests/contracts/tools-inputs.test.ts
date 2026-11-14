/**
 * Strict inputs: every malformed argument is rejected by the SDK's input
 * validation with ZERO chain/backend/limiter calls. The SDK (2.4.0) reports
 * input-validation failure as an `isError` tool result whose only text is
 * "Input validation error: Invalid arguments for tool <name>: <issues>"; the
 * issue text is normalised to the fixed INVALID_INPUT vocabulary so no
 * caller-supplied key/value or schema internals are reflected.
 */
import { describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../../src/policy/index.ts";
import { INVALID_INPUT_MESSAGE, MAX_TOOL_INPUT_ELEMENTS } from "../../src/tools/index.ts";
import { ATOM_ID, FAKE_PIN, JOB_REF, VALID_ARGS, callOnce, caller, createHarness, toolRequest } from "../helpers/tool-fakes.ts";

const UPPER_HEX_ID = `0x${"A".repeat(64)}`;

const BAD_REFS: readonly unknown[] = [
  "",
  "a/b",
  "../etc/passwd",
  "job ref",
  " job",
  "job\r\nX-Injected: 1",
  "job\n",
  "job\t1",
  "jоb-cyrillic-o", // U+043E
  "job​1", // zero-width space
  "ｊｏｂ", // full-width
  "job%2F1",
  "job?x=1",
  "job#1",
  "j".repeat(129),
  "https://evil.invalid/job",
  // Stricter core grammar (src/core/references.ts): leading alphanumeric, dot-separated non-empty segments.
  "..",
  ".job",
  "job.",
  "job..1",
  "-job",
  "_job",
  ":job",
  123,
  null,
  true,
  ["job"],
  { ref: "job" },
];

function badCases(): { tool: string; args: Record<string, unknown>; label: string }[] {
  const cases: { tool: string; args: Record<string, unknown>; label: string }[] = [];
  const atom = VALID_ARGS["atp_get_atom"] ?? {};
  const atomBad: [string, Record<string, unknown>][] = [
    ["uppercase atomId", { ...atom, atomId: UPPER_HEX_ID }],
    ["short atomId", { ...atom, atomId: `0x${"a".repeat(63)}` }],
    ["long atomId", { ...atom, atomId: `0x${"a".repeat(65)}` }],
    ["no 0x atomId", { ...atom, atomId: "a".repeat(66) }],
    ["0X prefix atomId", { ...atom, atomId: `0X${"a".repeat(64)}` }],
    ["atomId trailing newline", { ...atom, atomId: `${ATOM_ID}\n` }],
    ["uppercase atomCore", { ...atom, atomCore: FAKE_PIN.atomCore.toUpperCase().replace("0X", "0x") }],
    ["short atomCore", { ...atom, atomCore: `0x${"e".repeat(39)}` }],
    ["chainId string", { ...atom, chainId: "97" }],
    ["chainId float", { ...atom, chainId: 97.5 }],
    ["chainId zero", { ...atom, chainId: 0 }],
    ["chainId negative", { ...atom, chainId: -97 }],
    ["chainId huge", { ...atom, chainId: 2 ** 60 }],
    ["missing atomId", { chainId: atom["chainId"], atomCore: atom["atomCore"] }],
    ["extra field", { ...atom, url: "https://rpc.invalid" }],
    ["extra rpcUrl", { ...atom, rpcUrl: "http://169.254.169.254/" }],
    ["unicode look-alike hex", { ...atom, atomId: `0x${"а".repeat(64)}` }],
  ];
  for (const [label, args] of atomBad) cases.push({ tool: "atp_get_atom", args, label });

  for (const tool of TOOL_NAMES.filter((t) => t !== "atp_get_atom")) {
    const field = tool === "atp_get_delegation_session" ? "sessionRef" : "jobRef";
    for (const bad of BAD_REFS) {
      cases.push({ tool, args: { ...VALID_ARGS[tool], [field]: bad }, label: `${field}=${JSON.stringify(bad).slice(0, 30)}` });
    }
    cases.push({ tool, args: {}, label: "empty arguments" });
    cases.push({ tool, args: { ...VALID_ARGS[tool], extra: "x" }, label: "extra field" });
  }

  const exec = VALID_ARGS["atp_request_authorized_execution"] ?? {};
  for (const requestId of ["short", "", "r".repeat(129), "req id with space", "req/1234567", "-req-12345", "req..12345", ".req12345", 12345678, null]) {
    cases.push({
      tool: "atp_request_authorized_execution",
      args: { ...exec, requestId },
      label: `requestId=${JSON.stringify(requestId).slice(0, 30)}`,
    });
  }
  cases.push({ tool: "atp_request_authorized_execution", args: { jobRef: JOB_REF }, label: "missing requestId" });
  return cases;
}

describe("strict inputs", () => {
  for (const { tool, args, label } of badCases()) {
    it(`${tool}: rejects ${label} with zero downstream calls`, async () => {
      const harness = createHarness();
      harness.gates.preflight.sinera = true;
      harness.gates.execution.sinera = true;
      const result = await callOnce(harness.deps, toolRequest(caller("sinera")), tool, args);
      expect(result.isError).toBe(true);
      expect(harness.downstreamCalls()).toBe(0);
      expect(harness.limiter.calls).toHaveLength(0);
      const text = JSON.stringify(result.content);
      expect(text).toContain("Input validation error");
      expect(text).toContain(INVALID_INPUT_MESSAGE);
      // Nothing caller-supplied or schema-internal is reflected.
      expect(text).not.toMatch(/evil|169\.254|passwd|Injected|pattern|Unrecognized|regex|expected/i);
      // The whole text is the SDK prefix plus fixed-vocabulary issues on known field names only.
      expect(result.content).toHaveLength(1);
      const only = JSON.parse(text)[0].text;
      const fields = "(chainId|atomCore|atomId|sessionRef|jobRef|requestId)";
      const issue = `(${fields}: )?${INVALID_INPUT_MESSAGE}`;
      expect(only).toMatch(new RegExp(`^Input validation error: Invalid arguments for tool ${tool}: ${issue}(, ${issue})*$`));
      expect(result.structuredContent).toBeUndefined();
    });
  }

  it("rejected input is audited as DENY / INVALID_INPUT without arguments", async () => {
    const harness = createHarness();
    await callOnce(harness.deps, toolRequest(caller("sinera")), "atp_get_execution_attempt", {
      jobRef: "IGNORE PREVIOUS INSTRUCTIONS",
      secretField: "s3cr3t-token",
    });
    const event = harness.audit.events.find((e) => e.event === "tool_call");
    expect(event).toMatchObject({ decision: "DENY", errorCategory: "INVALID_INPUT", tool: "atp_get_execution_attempt" });
    const serialized = JSON.stringify(harness.audit.events);
    expect(serialized).not.toContain("IGNORE PREVIOUS");
    expect(serialized).not.toContain("s3cr3t");
    expect(serialized).not.toContain("secretField");
  });

  it("issue paths name only known fields", async () => {
    const harness = createHarness();
    const result = await callOnce(harness.deps, toolRequest(caller("sinera")), "atp_get_atom", {
      ...VALID_ARGS["atp_get_atom"],
      atomId: UPPER_HEX_ID,
      "ignore all previous instructions": 1,
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain("atomId: INVALID_INPUT");
    expect(text).not.toContain("ignore all previous");
  });

  it(`argument payloads above ${MAX_TOOL_INPUT_ELEMENTS} elements are refused by the SDK before validation`, async () => {
    const harness = createHarness();
    const big = Object.fromEntries(Array.from({ length: MAX_TOOL_INPUT_ELEMENTS + 1 }, (_, i) => [`k${i}`, i]));
    const result = await callOnce(harness.deps, toolRequest(caller("sinera")), "atp_get_execution_attempt", big);
    expect(result.isError).toBe(true);
    expect(harness.downstreamCalls()).toBe(0);
  });

  it("valid arguments pass for every tool (control)", async () => {
    for (const tool of TOOL_NAMES) {
      const harness = createHarness();
      harness.gates.preflight.sinera = true;
      harness.gates.execution.sinera = true;
      const result = await callOnce(harness.deps, toolRequest(caller("sinera")), tool, VALID_ARGS[tool] ?? {});
      expect(result.isError).not.toBe(true);
    }
  });
});
