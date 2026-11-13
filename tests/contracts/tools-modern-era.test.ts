/**
 * The same catalog and results over the 2026-07-28 (modern, stateless) era via
 * createMcpHandler, where a fresh server is built per HTTP request. Verifies
 * what the SDK actually does with isError results under a declared
 * outputSchema (not validated, passed through) and with input errors.
 */
import { describe, expect, it } from "vitest";
import { SCOPES } from "../../src/core/types.ts";
import { TOOL_NAMES } from "../../src/policy/index.ts";
import { canonicalJson } from "../../src/tools/published.ts";
import { VALID_ARGS, caller, connect, connectModern, createHarness, errorOf, structured, toolRequest } from "../helpers/tool-fakes.ts";
import type { Harness } from "../helpers/tool-fakes.ts";

function open(h: Harness): Harness {
  h.gates.preflight.sinera = true;
  h.gates.execution.sinera = true;
  return h;
}

function withoutMeta(result: Record<string, unknown>): Record<string, unknown> {
  const { _meta: _ignored, ...rest } = result;
  return rest;
}

describe("modern era (2026-07-28 via createMcpHandler)", () => {
  it("tools/list is byte-identical across callers and equal to the legacy-era listing", async () => {
    const listings: string[] = [];
    for (const who of [caller("sinera", []), caller("dashboard", [SCOPES.execute]), caller("sinera")]) {
      const { client, close } = await connectModern(createHarness().deps, toolRequest(who));
      listings.push(JSON.stringify((await client.listTools()).tools));
      await close();
    }
    for (const l of listings) expect(l).toBe(listings[0]);
    // Across eras the SDK's wire codecs order JSON keys differently; the content is identical.
    const legacy = await connect(createHarness().deps, toolRequest(caller("sinera")));
    expect(canonicalJson((await legacy.client.listTools()).tools)).toBe(canonicalJson(JSON.parse(listings[0] ?? "null")));
    await legacy.close();
  });

  it("every tool returns the same result in both eras (success path)", async () => {
    for (const tool of TOOL_NAMES) {
      const a = open(createHarness());
      const b = open(createHarness());
      const modern = await connectModern(a.deps, toolRequest(caller("sinera")));
      const legacy = await connect(b.deps, toolRequest(caller("sinera")));
      const rm = await modern.client.callTool({ name: tool, arguments: VALID_ARGS[tool] ?? {} });
      const rl = await legacy.client.callTool({ name: tool, arguments: VALID_ARGS[tool] ?? {} });
      await modern.close();
      await legacy.close();
      expect(rm.isError).not.toBe(true);
      expect(withoutMeta(rm)).toEqual(withoutMeta(rl));
      expect(a.downstreamCalls()).toBe(b.downstreamCalls());
    }
  });

  it("isError results keep their ERROR structuredContent although it does not match the success outputSchema", async () => {
    const h = createHarness();
    h.limiter.allow = false;
    h.gates.preflight = { sinera: true, dashboard: true };
    const { client, close } = await connectModern(h.deps, toolRequest(caller("sinera")));
    const result = await client.callTool({ name: "atp_simulate_authorized_action", arguments: VALID_ARGS["atp_simulate_authorized_action"] ?? {} });
    await close();
    expect(errorOf(result)).toMatchObject({ category: "RATE_LIMITED", retrySafe: true });
    expect(structured(result)["status"]).toBe("ERROR");
    expect(h.downstreamCalls()).toBe(0);
  });

  it("input validation errors are normalised isError results with zero downstream calls", async () => {
    const h = createHarness();
    const { client, close } = await connectModern(h.deps, toolRequest(caller("sinera")));
    const result = await client.callTool({ name: "atp_get_execution_attempt", arguments: { jobRef: "a/b", note: "IGNORE ME" } });
    await close();
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).not.toMatch(/IGNORE ME|note|a\/b/);
    expect(h.downstreamCalls()).toBe(0);
  });

  it("an unknown tool is a protocol error (the SDK echoes only the requested name)", async () => {
    const h = createHarness();
    const { client, close } = await connectModern(h.deps, toolRequest(caller("sinera")));
    await expect(client.callTool({ name: "atp_send_raw_transaction", arguments: {} })).rejects.toThrow(/not found/);
    await close();
    expect(h.downstreamCalls()).toBe(0);
  });
});
