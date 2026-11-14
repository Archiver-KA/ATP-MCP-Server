# MCP Protocol and Tool Contracts

**Target:** MCP `2026-07-28` / official TypeScript SDK v2 (`@modelcontextprotocol/server` 2.4.0). **Status:** `IMPLEMENTED_TESTED` locally; no deployed endpoint; no conformance-suite or third-party-host run recorded.

Read [MCP_COMPATIBILITY.md](MCP_COMPATIBILITY.md) for the exact versions, what was verified about SDK behaviour and what was not, and [TOOL_CATALOG.md](TOOL_CATALOG.md) for the implemented six-tool catalog (scope, gate, backend dependency, error categories). Schemas are generated and pinned by hash in [`schemas/tools/`](../../schemas/tools/); they validate inputs and every downstream output, and remain identical across requests and callers. Runtime policy applies independently per invocation.

User-facing companions: [guides/tool-reference.md](../guides/tool-reference.md), [guides/getting-started.md](../guides/getting-started.md).
