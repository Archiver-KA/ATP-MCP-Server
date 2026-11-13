# Schemas

| Path | Origin | Status |
| --- | --- | --- |
| [`tools/`](tools/) | **Generated** from `src/tools/schemas.ts`, `src/tools/catalog.ts` and `src/policy/tool-policy.ts` by `scripts/generate-schemas.ts` | `IMPLEMENTED_TESTED`. JSON Schema draft 2020-12; `catalog.json` lists the six tools with title, description, annotations, risk class, required scope and a sha256 per input/output schema; `error.output.json` is the error result; `CATALOG.sha256` is the hash of the canonical catalog |
| [`application-adapter-api-v1.openapi.json`](application-adapter-api-v1.openapi.json) | Hand-written OpenAPI 3.1 | `DESIGN_PROPOSAL`: no application implements it. Companion: [docs/guides/application-adapter-api.md](../docs/guides/application-adapter-api.md) |

## Never hand-edit `tools/`

```bash
npm run schemas:generate   # rewrite schemas/tools/ from the code
npm run schemas:check      # fail if the committed files differ from the code
```

Rendering is deterministic (recursively sorted keys), so the files and hashes change only when a schema, title, description, annotation or policy row changes. [`tests/contracts/tools-catalog.test.ts`](../tests/contracts/tools-catalog.test.ts) also fails on stale files, a wrong catalog hash, and any forbidden tool or property name. A change to a published schema is a catalog change: decide on `CATALOG_VERSION` and update the docs.

[`tests/contracts/references-single-source.test.ts`](../tests/contracts/references-single-source.test.ts) asserts that the identifier `pattern` strings in the generated tool schemas, the OpenAPI document and `src/core/references.ts` are identical. [`tests/integration/backend-contract.test.ts`](../tests/integration/backend-contract.test.ts) asserts the OpenAPI document and the client implementation agree (paths, patterns, closed schemas, error codes, `DESIGN_PROPOSAL` status).

## Design rules

Finite sizes; no amount coercion (uint values are canonical decimal strings, ids are lowercase hex); no permissive transaction fields. Inputs use the full `chainId + atomCore + atomId` locator and opaque, non-secret job and session references. Prohibited in any schema: raw wallet keys, signer tokens, the signer's `leaseToken`, arbitrary URLs, caller-selected privileged tenant, raw calldata or signatures. CAEM IR schemas are semantic source references, **not** MCP authorization schemas; link to restricted-use CAEM content, do not copy it. Do not commit secrets or sample signed payloads.
