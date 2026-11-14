import { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult, StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type * as z from "zod";
import { TOOL_NAMES, TOOL_POLICIES } from "../policy/tool-policy.ts";
import type { ToolName } from "../policy/tool-policy.ts";
import { TOOL_CATALOG } from "./catalog.ts";
import type { ToolDeps, ToolRequest } from "./deps.ts";
import { TOOL_IMPLEMENTATIONS } from "./handlers.ts";
import { emitAudit, runTool } from "./pipeline.ts";
import { CORRELATION_ID_PATTERN } from "./schemas.ts";

/**
 * Largest combined number of array elements and object members a `tools/call`
 * `arguments` payload may carry (SDK-enforced before input validation). The
 * largest input has three members.
 */
export const MAX_TOOL_INPUT_ELEMENTS = 8;

/** Fixed text the SDK reports for every input-validation issue. */
export const INVALID_INPUT_MESSAGE = "INVALID_INPUT";

/**
 * Builds a fresh MCP server for ONE HTTP request. The registered catalog is
 * identical for every caller (authorization is per call, inside runTool);
 * only the per-call decisions use `request.caller`.
 */
export function createAtpMcpServer(deps: ToolDeps, request: ToolRequest): McpServer {
  if (!CORRELATION_ID_PATTERN.test(request.correlationId)) {
    // Programming error in the transport layer; refuse to build a server that would echo it.
    throw new TypeError("correlationId does not match the allowed pattern");
  }
  const server = new McpServer(
    { name: deps.serverInfo.name, version: deps.serverInfo.version },
    { maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS, capabilities: { tools: { listChanged: false } } },
  );
  for (const name of TOOL_NAMES) registerCatalogTool(server, name, deps, request);
  return server;
}

function registerCatalogTool(server: McpServer, name: ToolName, deps: ToolDeps, request: ToolRequest): void {
  const implementation = TOOL_IMPLEMENTATIONS[name];
  const catalog = TOOL_CATALOG[name];
  const policy = TOOL_POLICIES[name];
  server.registerTool(
    name,
    {
      title: catalog.title,
      description: catalog.description,
      inputSchema: sanitizedInputSchema(implementation.input, () =>
        emitAudit(deps, {
          event: "tool_call",
          correlationId: request.correlationId,
          tool: name,
          application: request.caller.application,
          clientId: request.caller.clientId,
          subject: request.caller.subject,
          decision: "DENY",
          outcome: "ERROR",
          errorCategory: "INVALID_INPUT",
          reasonCode: "INPUT_SCHEMA_VIOLATION",
        }),
      ),
      outputSchema: implementation.output,
      annotations: { ...catalog.annotations },
    },
    async (args, ctx): Promise<CallToolResult> => {
      const outcome = await runTool({
        name,
        policy,
        implementation,
        args,
        deps,
        request,
        callSignal: ctx.mcpReq.signal,
      });
      const result: CallToolResult = {
        content: [{ type: "text", text: outcome.text }],
        structuredContent: outcome.structuredContent,
      };
      if (outcome.isError) result.isError = true;
      return result;
    },
  );
}

/**
 * Wraps a strict zod input schema for the SDK. The published JSON Schema is
 * zod's own; validation is zod's own; only the issue text is normalised to a
 * fixed vocabulary so that no caller-supplied key or value, and no internal
 * detail, is reflected back to the model. Issues on known fields keep the
 * field name as their path.
 */
export function sanitizedInputSchema<S extends z.ZodObject>(
  schema: S,
  onInvalid: () => void,
): StandardSchemaWithJSON<z.input<S>, z.output<S>> {
  const knownKeys = new Set(Object.keys(schema.shape));
  return {
    "~standard": {
      version: 1,
      vendor: "atp-mcp-server",
      validate: (value: unknown) => {
        const parsed = schema.safeParse(value);
        if (parsed.success) return { value: parsed.data };
        onInvalid();
        const fields = new Set<string>();
        let unscoped = false;
        for (const issue of parsed.error.issues) {
          const head = issue.path[0];
          if (issue.code !== "unrecognized_keys" && typeof head === "string" && knownKeys.has(head)) fields.add(head);
          else unscoped = true;
        }
        const issues = [...fields].sort().map((field) => ({ message: INVALID_INPUT_MESSAGE, path: [field] }));
        if (unscoped || issues.length === 0) issues.push({ message: INVALID_INPUT_MESSAGE, path: [] });
        return { issues };
      },
      jsonSchema: schema["~standard"].jsonSchema,
    },
  };
}
