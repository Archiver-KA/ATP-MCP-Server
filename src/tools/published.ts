/**
 * Published, hash-pinned JSON Schema (draft 2020-12) for the tool catalog.
 *
 * Rendering is deterministic: keys are sorted recursively, so the files, the
 * per-schema hashes and CATALOG.sha256 change only when a schema, title,
 * description, annotation or policy row changes. Used by
 * scripts/generate-schemas.ts (write / --check) and by the contract tests.
 *
 * Imports zod + node:crypto only (no SDK) so it runs under
 * `node --experimental-strip-types`.
 */
import { createHash } from "node:crypto";
import type * as z from "zod";
import { TOOL_NAMES, TOOL_POLICIES } from "../policy/tool-policy.ts";
import type { ToolName } from "../policy/tool-policy.ts";
import { CATALOG_VERSION, MCP_PROTOCOL_REVISION, TOOL_CATALOG } from "./catalog.ts";
import { TOOL_SCHEMAS, toolErrorSchema } from "./schemas.ts";

export const PUBLISHED_DIR = "schemas/tools";
export const JSON_SCHEMA_TARGET = "draft-2020-12";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** Recursively key-sorted JSON with no insignificant whitespace. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeys(Reflect.get(value, key));
    }
    return out;
  }
  return value;
}

function pretty(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

/** JSON Schema of a tool input, exactly as zod's Standard JSON Schema export produces it. */
export function inputJsonSchema(schema: z.ZodObject): Record<string, unknown> {
  return schema["~standard"].jsonSchema.input({ target: JSON_SCHEMA_TARGET });
}

/**
 * JSON Schema of a tool output. Mirrors the SDK's one normalisation for
 * outputs: a typeless root whose union members are all objects gets
 * `type: "object"` (SDK `standardSchemaToJsonSchema(…, "output")`).
 */
export function outputJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = schema["~standard"].jsonSchema.output({ target: JSON_SCHEMA_TARGET });
  if (json["type"] !== undefined) return json;
  const members = json["oneOf"] ?? json["anyOf"];
  if (
    Array.isArray(members) &&
    members.length > 0 &&
    members.every((m: unknown) => typeof m === "object" && m !== null && Reflect.get(m, "type") === "object")
  ) {
    return { type: "object", ...json };
  }
  return json;
}

export function toolJsonSchemas(name: ToolName): { input: Record<string, unknown>; output: Record<string, unknown> } {
  const schemas = TOOL_SCHEMAS[name];
  return { input: inputJsonSchema(schemas.input), output: outputJsonSchema(schemas.output) };
}

export interface PublishedFiles {
  /** Repository-relative path → exact file content. */
  readonly files: ReadonlyMap<string, string>;
  readonly catalog: Record<string, unknown>;
  readonly catalogSha256: string;
}

export function renderPublishedFiles(): PublishedFiles {
  const files = new Map<string, string>();
  const ref = (fileName: string, schema: unknown) => {
    files.set(`${PUBLISHED_DIR}/${fileName}`, pretty(schema));
    return { file: fileName, sha256: sha256Hex(canonicalJson(schema)) };
  };

  const tools = TOOL_NAMES.map((name) => {
    const { input, output } = toolJsonSchemas(name);
    const meta = TOOL_CATALOG[name];
    const policy = TOOL_POLICIES[name];
    return {
      name,
      title: meta.title,
      description: meta.description,
      annotations: { ...meta.annotations },
      riskClass: policy.riskClass,
      requiredScope: policy.requiredScope,
      inputSchema: ref(`${name}.input.json`, input),
      outputSchema: ref(`${name}.output.json`, output),
    };
  });
  const catalog = {
    catalogVersion: CATALOG_VERSION,
    protocolRevision: MCP_PROTOCOL_REVISION,
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    hashAlgorithm: "sha256 over recursively key-sorted compact JSON",
    tools,
    errorResult: ref("error.output.json", outputJsonSchema(toolErrorSchema)),
  };
  files.set(`${PUBLISHED_DIR}/catalog.json`, pretty(catalog));
  const catalogSha256 = sha256Hex(canonicalJson(catalog));
  files.set(`${PUBLISHED_DIR}/CATALOG.sha256`, `${catalogSha256}\n`);
  return { files, catalog, catalogSha256 };
}

/**
 * Compare rendered files with what is on disk. `read` returns undefined for a
 * missing file; `existing` lists generated-looking files currently present
 * in the directory so stale leftovers are reported too.
 */
export function diffPublishedFiles(
  read: (relativePath: string) => string | undefined,
  existing: readonly string[],
): string[] {
  const { files } = renderPublishedFiles();
  const problems: string[] = [];
  for (const [path, content] of files) {
    const onDisk = read(path);
    if (onDisk === undefined) problems.push(`missing: ${path}`);
    else if (onDisk !== content) problems.push(`stale: ${path}`);
  }
  for (const path of existing) {
    if (!files.has(path)) problems.push(`unexpected: ${path}`);
  }
  return problems.sort();
}
