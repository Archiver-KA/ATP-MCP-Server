/**
 * One identifier grammar: the committed tool schemas (schemas/tools/*.json),
 * the Application Adapter API OpenAPI document and src/core/references.ts
 * carry byte-identical `pattern` strings for every shared identifier, and the
 * tool layer and backend adapter re-export the very same RegExp objects.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as core from "../../src/core/references.ts";
import * as adapter from "../../src/adapters/app/index.ts";
import * as tools from "../../src/tools/index.ts";

const root = join(import.meta.dirname, "..", "..");
const readJson = (relative: string): unknown => JSON.parse(readFileSync(join(root, relative), "utf8"));

function at(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, key)) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

/** Every (propertyName -> pattern) pair found anywhere in a JSON document. */
function propertyPatterns(document: unknown): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    const properties = Reflect.get(node, "properties");
    if (typeof properties === "object" && properties !== null) {
      for (const [name, schema] of Object.entries(properties)) {
        const collect = (s: unknown): void => {
          const pattern = at(s, "pattern");
          if (typeof pattern === "string") {
            const set = found.get(name) ?? new Set<string>();
            set.add(pattern);
            found.set(name, set);
          }
          for (const key of ["oneOf", "anyOf"]) {
            const members = at(s, key);
            if (Array.isArray(members)) members.forEach(collect);
          }
        };
        collect(schema);
      }
    }
    for (const child of Object.values(node)) walk(child);
  };
  walk(document);
  return found;
}

const TOOL_FILES = [
  "atp_get_atom",
  "atp_get_delegation_session",
  "atp_get_execution_attempt",
  "atp_simulate_authorized_action",
  "atp_request_authorized_execution",
  "atp_get_execution_result",
].flatMap((name) => [`schemas/tools/${name}.input.json`, `schemas/tools/${name}.output.json`]);

function mergedToolPatterns(): Map<string, Set<string>> {
  const merged = new Map<string, Set<string>>();
  for (const file of [...TOOL_FILES, "schemas/tools/error.output.json"]) {
    for (const [name, patterns] of propertyPatterns(readJson(file))) {
      const set = merged.get(name) ?? new Set<string>();
      for (const p of patterns) set.add(p);
      merged.set(name, set);
    }
  }
  return merged;
}

/** Shared identifier fields and the one core constant each must carry. */
const SHARED_FIELDS: Readonly<Record<string, RegExp>> = {
  jobRef: core.JOB_REF_PATTERN,
  sessionRef: core.SESSION_REF_PATTERN,
  requestId: core.REQUEST_ID_PATTERN,
  upstreamCode: core.UPSTREAM_CODE_PATTERN,
  sessionId: core.HEX32_PATTERN,
  atomId: core.HEX32_PATTERN,
  transactionHash: core.HEX32_PATTERN,
  name: core.PREFLIGHT_CHECK_NAME_PATTERN,
  code: core.UPSTREAM_CODE_PATTERN,
};

describe("reference grammar has a single source (src/core/references.ts)", () => {
  const toolPatterns = mergedToolPatterns();
  const openApiPatterns = propertyPatterns(readJson("schemas/application-adapter-api-v1.openapi.json"));

  for (const [field, constant] of Object.entries(SHARED_FIELDS)) {
    it(`${field}: tool schemas === OpenAPI === core (${constant.source})`, () => {
      expect([...(toolPatterns.get(field) ?? [])]).toEqual([constant.source]);
      expect([...(openApiPatterns.get(field) ?? [])]).toEqual([constant.source]);
    });
  }

  it("every hex/address field in the tool schemas uses the core hex/address patterns", () => {
    const allowedHex = new Set([core.HEX32_PATTERN.source, core.ADDRESS_PATTERN.source]);
    for (const [field, patterns] of toolPatterns) {
      for (const p of patterns) {
        if (p.startsWith("^0x")) expect(allowedHex.has(p), `${field}: ${p}`).toBe(true);
      }
    }
  });

  it("error correlationId uses the core correlation-id pattern", () => {
    expect([...(toolPatterns.get("correlationId") ?? [])]).toEqual([core.CORRELATION_ID_PATTERN.source]);
  });

  it("the tool layer and the backend adapter re-export the same RegExp objects", () => {
    expect(tools.JOB_REF_PATTERN).toBe(core.JOB_REF_PATTERN);
    expect(tools.SESSION_REF_PATTERN).toBe(core.SESSION_REF_PATTERN);
    expect(tools.REQUEST_ID_PATTERN).toBe(core.REQUEST_ID_PATTERN);
    expect(tools.UPSTREAM_CODE_PATTERN).toBe(core.UPSTREAM_CODE_PATTERN);
    expect(tools.HEX32_PATTERN).toBe(core.HEX32_PATTERN);
    expect(tools.ADDRESS_PATTERN).toBe(core.ADDRESS_PATTERN);
    expect(adapter.JOB_REF_PATTERN).toBe(core.JOB_REF_PATTERN);
    expect(adapter.SESSION_REF_PATTERN).toBe(core.SESSION_REF_PATTERN);
    expect(adapter.REQUEST_ID_PATTERN).toBe(core.REQUEST_ID_PATTERN);
    expect(adapter.UPSTREAM_CODE_PATTERN).toBe(core.UPSTREAM_CODE_PATTERN);
    expect(adapter.HEX32_PATTERN).toBe(core.HEX32_PATTERN);
  });

  it("the grammar rejects traversal-like, leading-punctuation and empty-segment references", () => {
    for (const bad of ["..", ".a", "a.", "a..b", "-a", "_a", ":a", "a/b", "a b", "", "a".repeat(129)]) {
      expect(core.isJobRef(bad), bad).toBe(false);
      expect(core.isSessionRef(bad), bad).toBe(false);
    }
    for (const good of ["a", "job-1", "job_1.v2", "ns:job.123", "A".repeat(128)]) {
      expect(core.isJobRef(good), good).toBe(true);
    }
    expect(core.isRequestId("1234567")).toBe(false);
    expect(core.isRequestId(crypto.randomUUID())).toBe(true);
  });

  it("the transport's correlation id (crypto.randomUUID) satisfies the accepted correlation grammar", () => {
    for (let i = 0; i < 256; i += 1) expect(core.isCorrelationId(crypto.randomUUID())).toBe(true);
  });
});
