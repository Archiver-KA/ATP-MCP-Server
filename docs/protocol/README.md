# MCP Protocol and Tool Contracts

**Target:** MCP `2026-07-28` / official TypeScript SDK v2. **Status:** DESIGN_PROPOSAL, zero running endpoints.

Read [MCP_COMPATIBILITY.md](MCP_COMPATIBILITY.md) before choosing a transport/library and [TOOL_CATALOG.md](TOOL_CATALOG.md) before exposing any tool. Schemas MUST be pinned by hash, validate inputs and downstream outputs, and remain stable across requests as required by the target protocol. Do not emit client-dependent tool catalogs that imply an authorization grant. Runtime policy applies independently per invocation.

At this stage there is **no implemented MCP server**. No official tool name or external endpoint is implied by the proposed catalog.