import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SCOPES } from "../../src/core/types.ts";
import { TOOL_NAMES, TOOL_POLICIES } from "../../src/policy/index.ts";
import { TOOL_CATALOG } from "../../src/tools/catalog.ts";
import {
  PUBLISHED_DIR,
  canonicalJson,
  diffPublishedFiles,
  renderPublishedFiles,
  sha256Hex,
  toolJsonSchemas,
} from "../../src/tools/published.ts";
import { caller, connect, createHarness, toolRequest } from "../helpers/tool-fakes.ts";

const ROOT = resolve(import.meta.dirname, "../..");

const EXPECTED_NAMES = [
  "atp_get_atom",
  "atp_get_delegation_session",
  "atp_get_execution_attempt",
  "atp_simulate_authorized_action",
  "atp_request_authorized_execution",
  "atp_get_execution_result",
];

/** Exact (case-insensitive) property names that must never appear in any tool schema. */
const FORBIDDEN_PROPERTY_NAMES = [
  "calldata",
  "signature",
  "privatekey",
  "leasetoken",
  "servicetoken",
  "accesstoken",
  "bearer",
  "rpcurl",
  "url",
  "uri",
  "endpoint",
  "rootaddress",
  "tenant",
  "tenantid",
  "account",
  "application",
  "wallet",
  "amount",
  "payee",
  "to",
  "data",
  "value",
  "rawtransaction",
  "transaction",
  "abi",
  "nonce",
  "intentsalt",
  "secret",
  "password",
  "apikey",
];
/** Substrings that must not appear in any property name. */
const FORBIDDEN_SUBSTRINGS = ["calldata", "signature", "privatekey", "secret", "password", "lease", "rpc", "bearer"];
const FORBIDDEN_TOOL_FRAGMENTS = ["arbitrary", "raw", "sign", "private", "fetch", "url", "approve", "admin", "send", "transfer"];

function propertyNames(schema: unknown, out: string[] = []): string[] {
  if (Array.isArray(schema)) {
    for (const item of schema) propertyNames(item, out);
  } else if (typeof schema === "object" && schema !== null) {
    for (const [key, value] of Object.entries(schema)) {
      if (key === "properties" && typeof value === "object" && value !== null) out.push(...Object.keys(value));
      propertyNames(value, out);
    }
  }
  return out;
}

async function listToolsRaw(application: "sinera" | "dashboard", scopes: readonly string[]): Promise<string> {
  const harness = createHarness();
  const { client, close } = await connect(harness.deps, toolRequest(caller(application, scopes)));
  try {
    const listed = await client.listTools();
    expect(harness.downstreamCalls()).toBe(0);
    return JSON.stringify(listed.tools);
  } finally {
    await close();
  }
}

describe("tool catalog", () => {
  it("has exactly the six fixed tool names, each with a policy row and catalog entry", () => {
    expect([...TOOL_NAMES]).toEqual(EXPECTED_NAMES);
    expect(Object.keys(TOOL_POLICIES).sort()).toEqual([...EXPECTED_NAMES].sort());
    expect(Object.keys(TOOL_CATALOG).sort()).toEqual([...EXPECTED_NAMES].sort());
  });

  it("tools/list serves exactly the six tools", async () => {
    const tools = JSON.parse(await listToolsRaw("sinera", [SCOPES.read]));
    expect(tools.map((t: { name: string }) => t.name)).toEqual(EXPECTED_NAMES);
  });

  it("tools/list is byte-identical for every caller, scope set and application", async () => {
    const variants = await Promise.all([
      listToolsRaw("sinera", []),
      listToolsRaw("sinera", [SCOPES.read]),
      listToolsRaw("sinera", [SCOPES.read, SCOPES.preflight, SCOPES.execute]),
      listToolsRaw("dashboard", []),
      listToolsRaw("dashboard", [SCOPES.execute]),
      listToolsRaw("dashboard", ["atp:*", "atp:admin"]),
    ]);
    for (const v of variants) expect(v).toBe(variants[0]);
  });

  it("served schemas, titles, descriptions and annotations equal the published catalog", async () => {
    const { catalog } = renderPublishedFiles();
    const served = JSON.parse(await listToolsRaw("sinera", [SCOPES.read]));
    const published = catalog["tools"];
    if (!Array.isArray(published)) throw new Error("catalog.tools missing");
    for (const tool of served) {
      const entry = published.find((p: { name: string }) => p.name === tool.name);
      expect(entry).toBeDefined();
      expect(tool.title).toBe(entry.title);
      expect(tool.description).toBe(entry.description);
      expect(tool.annotations).toEqual(entry.annotations);
      const expected = toolJsonSchemas(tool.name);
      expect(canonicalJson(tool.inputSchema)).toBe(canonicalJson(expected.input));
      expect(canonicalJson(tool.outputSchema)).toBe(canonicalJson(expected.output));
      expect(sha256Hex(canonicalJson(tool.inputSchema))).toBe(entry.inputSchema.sha256);
      expect(sha256Hex(canonicalJson(tool.outputSchema))).toBe(entry.outputSchema.sha256);
    }
  });

  it("committed schemas/tools files are up to date (generate-schemas --check logic)", () => {
    const dir = join(ROOT, PUBLISHED_DIR);
    const existing = readdirSync(dir)
      .filter((n) => n.endsWith(".json") || n === "CATALOG.sha256")
      .map((n) => `${PUBLISHED_DIR}/${n}`);
    const problems = diffPublishedFiles((p) => {
      try {
        return readFileSync(join(ROOT, p), "utf8");
      } catch {
        return undefined;
      }
    }, existing);
    expect(problems).toEqual([]);
  });

  it("catalog hash equals committed CATALOG.sha256 and the canonicalised committed catalog.json", () => {
    const committedHash = readFileSync(join(ROOT, PUBLISHED_DIR, "CATALOG.sha256"), "utf8").trim();
    expect(committedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(renderPublishedFiles().catalogSha256).toBe(committedHash);
    const committedCatalog: unknown = JSON.parse(readFileSync(join(ROOT, PUBLISHED_DIR, "catalog.json"), "utf8"));
    expect(sha256Hex(canonicalJson(committedCatalog))).toBe(committedHash);
  });

  it("schema hashes in catalog.json match the committed schema files", () => {
    const catalog = JSON.parse(readFileSync(join(ROOT, PUBLISHED_DIR, "catalog.json"), "utf8"));
    for (const tool of catalog.tools) {
      for (const ref of [tool.inputSchema, tool.outputSchema]) {
        const file: unknown = JSON.parse(readFileSync(join(ROOT, PUBLISHED_DIR, ref.file), "utf8"));
        expect(sha256Hex(canonicalJson(file))).toBe(ref.sha256);
      }
    }
  });

  it("no forbidden tool names or schema property names anywhere in the catalog", () => {
    for (const name of TOOL_NAMES) {
      for (const fragment of FORBIDDEN_TOOL_FRAGMENTS) expect(name.includes(fragment)).toBe(false);
      const { input, output } = toolJsonSchemas(name);
      for (const prop of [...propertyNames(input), ...propertyNames(output)]) {
        const lower = prop.toLowerCase();
        expect(FORBIDDEN_PROPERTY_NAMES).not.toContain(lower);
        for (const s of FORBIDDEN_SUBSTRINGS) expect(lower.includes(s)).toBe(false);
      }
    }
  });

  it("inputs accept only the documented argument names", () => {
    const expected: Record<string, string[]> = {
      atp_get_atom: ["atomCore", "atomId", "chainId"],
      atp_get_delegation_session: ["sessionRef"],
      atp_get_execution_attempt: ["jobRef"],
      atp_simulate_authorized_action: ["jobRef"],
      atp_request_authorized_execution: ["jobRef", "requestId"],
      atp_get_execution_result: ["jobRef"],
    };
    for (const name of TOOL_NAMES) {
      const { input } = toolJsonSchemas(name);
      expect(input["additionalProperties"]).toBe(false);
      expect(Object.keys(input["properties"] ?? {}).sort()).toEqual(expected[name]);
      expect([...(input["required"] as string[])].sort()).toEqual(expected[name]);
    }
  });

  it("annotations: read-only for the five non-execute tools, honest hints for execute", () => {
    for (const name of TOOL_NAMES) {
      const a = TOOL_CATALOG[name].annotations;
      if (name === "atp_request_authorized_execution") {
        expect(a).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
      } else {
        expect(a.readOnlyHint).toBe(true);
        expect(a.destructiveHint).toBe(false);
      }
    }
  });

  it("descriptions state that the tool grants no authority", () => {
    for (const name of TOOL_NAMES) {
      const d = TOOL_CATALOG[name].description;
      expect(/grants no authority|is not ATP authority|never a success claim/i.test(d)).toBe(true);
      expect(d).not.toMatch(/\$\{|https?:/);
    }
  });
});
