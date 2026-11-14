/**
 * The published OpenAPI contract and the consumer implementation must agree:
 * same paths, same patterns, same error codes/statuses, DESIGN_PROPOSAL status.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ERROR_CATEGORIES } from "../../src/core/errors.ts";
import { JOB_ACTIONS, JOB_OBSERVATION_KINDS } from "../../src/core/types.ts";
import {
  BACKEND_ERROR_CODES,
  BACKEND_ERROR_TABLE,
  JOB_REF_PATTERN,
  OPERATION_PATHS,
  REQUEST_ID_PATTERN,
  SESSION_REF_PATTERN,
  UPSTREAM_CODE_PATTERN,
} from "../../src/adapters/app/index.ts";

const docText = readFileSync(new URL("../../schemas/application-adapter-api-v1.openapi.json", import.meta.url), "utf8");
const doc: unknown = JSON.parse(docText);

function get(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

describe("application-adapter-api-v1.openapi.json", () => {
  it("is OpenAPI 3.1 and marked DESIGN_PROPOSAL with the required disclaimers", () => {
    expect(get(doc, "openapi")).toBe("3.1.0");
    expect(get(doc, "info", "title")).toBe("ATP MCP Application Adapter API v1");
    const description = String(get(doc, "info", "description"));
    expect(description).toContain("DESIGN_PROPOSAL");
    expect(description).toContain("NOT implemented by any application today");
    expect(description).toContain("does NOT authorize anything");
    expect(description).toContain("`POST /attempts`");
    expect(description).toContain("OUT OF SCOPE");
  });

  it("has exactly the five POST operations at the implemented paths", () => {
    const paths = get(doc, "paths");
    expect(Object.keys(paths ?? {}).sort()).toEqual(Object.values(OPERATION_PATHS).sort());
    for (const path of Object.values(OPERATION_PATHS)) {
      expect(Object.keys(get(paths, path) ?? {})).toEqual(["post"]);
    }
    expect(docText).not.toMatch(/"\/attempts"/);
  });

  it("uses the same reference patterns as the implementation", () => {
    const schemas = get(doc, "components", "schemas");
    expect(get(schemas, "JobRequest", "properties", "jobRef", "pattern")).toBe(JOB_REF_PATTERN.source);
    expect(get(schemas, "ResolveSessionRequest", "properties", "sessionRef", "pattern")).toBe(SESSION_REF_PATTERN.source);
    expect(get(schemas, "ExecuteRequest", "properties", "requestId", "pattern")).toBe(REQUEST_ID_PATTERN.source);
    expect(get(schemas, "JobObservation", "properties", "upstreamCode", "pattern")).toBe(UPSTREAM_CODE_PATTERN.source);
  });

  it("response schemas are closed and enums match src/core/types.ts", () => {
    const schemas = get(doc, "components", "schemas");
    for (const name of ["SessionBinding", "JobObservation", "PreflightObservation", "PreflightCheck", "ErrorEnvelope", "CallerAssertion", "JobRequest", "ExecuteRequest", "ResolveSessionRequest"]) {
      expect(get(schemas, name, "additionalProperties")).toBe(false);
    }
    expect(get(schemas, "JobObservation", "properties", "kind", "enum")).toEqual([...JOB_OBSERVATION_KINDS]);
    expect(get(schemas, "JobObservation", "properties", "action", "enum")).toEqual([...JOB_ACTIONS]);
    expect(get(schemas, "ErrorEnvelope", "properties", "error", "properties", "code", "enum")).toEqual([...BACKEND_ERROR_CODES]);
  });

  it("every backend error code maps onto an ErrorCategory", () => {
    for (const code of BACKEND_ERROR_CODES) {
      expect(ERROR_CATEGORIES).toContain(BACKEND_ERROR_TABLE[code].category);
    }
  });

  it("contains the PROPOSED Sinera mapping with verified producer state names", () => {
    const description = String(get(doc, "info", "description"));
    expect(description).toContain("PROPOSED mapping");
    for (const state of ["CLAIMED", "HELD", "DONE", "RECORDED", "SUBMITTED", "CONFIRMED", "FAILED", "AMBIGUOUS", "NO_EFFECT"]) {
      expect(description).toContain(state);
    }
  });
});
