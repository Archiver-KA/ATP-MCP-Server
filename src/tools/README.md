# Tools

The fixed catalog of six tools. `IMPLEMENTED_TESTED` locally ([`tests/contracts/`](../../tests/contracts/README.md)). Catalog reference: [docs/protocol/TOOL_CATALOG.md](../../docs/protocol/TOOL_CATALOG.md); user reference: [docs/guides/tool-reference.md](../../docs/guides/tool-reference.md).

| File | Role |
| --- | --- |
| [`catalog.ts`](catalog.ts) | Static titles, descriptions, annotations, `CATALOG_VERSION`; no caller or upstream text ever enters them |
| [`schemas.ts`](schemas.ts) | Strict zod input/output schemas and the error result schema (single source of the published JSON Schemas) |
| [`pipeline.ts`](pipeline.ts) | The one pipeline: input re-validation, rate surcharge, policy, backend selection, handler, output validation, audit |
| [`handlers.ts`](handlers.ts) | Per-tool semantics; talks to ports only; execute-path error mapping to `RECONCILIATION_REQUIRED` |
| [`server.ts`](server.ts) | Builds a fresh `McpServer` per HTTP request; sanitizes SDK input-validation issue text |
| [`published.ts`](published.ts) | Deterministic rendering of `schemas/tools/` with hashes (used by `scripts/generate-schemas.ts`) |
| [`deps.ts`](deps.ts), [`index.ts`](index.ts) | Dependency and request types; exports |

Reads carry source and finality. Preflight never signs. The execute tool accepts only a non-secret `jobRef` and a replay id, never raw calldata, signature, amount, payee, the signer's lease or an arbitrary URL; unknown results are `RECONCILIATION_REQUIRED`, never success. Adding a tool: a policy row, catalog entry, schemas, handler, regenerated `schemas/tools/`, tests and docs ([AGENTS.md](../../AGENTS.md)).
