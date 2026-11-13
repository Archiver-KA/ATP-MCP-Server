/**
 * examples/*.json are snapshots of real tool invocations. This test re-runs
 * every scenario and requires byte equality with the committed file, and
 * validates every result against the published schemas. To regenerate after
 * an intentional change: ATP_UPDATE_EXAMPLES=1 npx vitest run tests/contracts/tools-examples.test.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REFERENCE_NOT_ACCESSIBLE } from "../../src/core/errors.ts";
import { BACKEND_ERROR_TABLE } from "../../src/adapters/app/contract.ts";
import { TOOL_SCHEMAS, toolErrorSchema } from "../../src/tools/schemas.ts";
import { EXAMPLE_SCENARIOS, renderExample } from "../helpers/tool-examples.ts";

const EXAMPLES_DIR = resolve(import.meta.dirname, "../../examples");
const UPDATE = process.env["ATP_UPDATE_EXAMPLES"] === "1";

describe("example reason codes are real", () => {
  it("cross-tenant-denial.json carries the adapter's real REFERENCE_NOT_ACCESSIBLE code", () => {
    const text = readFileSync(join(EXAMPLES_DIR, "cross-tenant-denial.json"), "utf8");
    expect(text).toContain(`"reasonCode": "${BACKEND_ERROR_TABLE.REFERENCE_NOT_ACCESSIBLE.reason}"`);
    expect(BACKEND_ERROR_TABLE.REFERENCE_NOT_ACCESSIBLE.reason).toBe(REFERENCE_NOT_ACCESSIBLE);
    expect(text).not.toContain("REFERENCE_NOT_VISIBLE");
  });
});

describe("synthetic examples", () => {
  for (const scenario of EXAMPLE_SCENARIOS) {
    it(`${scenario.file} matches a real invocation and the published schemas`, async () => {
      const rendered = await renderExample(scenario);
      const text = `${JSON.stringify(rendered, null, 2)}\n`;
      const path = join(EXAMPLES_DIR, scenario.file);
      if (UPDATE) writeFileSync(path, text, "utf8");
      expect(readFileSync(path, "utf8")).toBe(text);

      const result = rendered["result"];
      if (typeof result !== "object" || result === null) throw new Error("no result");
      const structuredContent: unknown = Reflect.get(result, "structuredContent");
      if (Reflect.get(result, "isError") === true) {
        expect(toolErrorSchema.safeParse(structuredContent).success).toBe(true);
      } else {
        expect(TOOL_SCHEMAS[scenario.tool].output.safeParse(structuredContent).success).toBe(true);
      }
      expect(TOOL_SCHEMAS[scenario.tool].input.safeParse(scenario.arguments).success).toBe(true);
      expect(text).not.toMatch(/leaseToken|serviceToken|calldata|privateKey|Bearer /);
    });
  }
});
