# Tests

Runner: vitest (`npm test` = `vitest run`; config [`vitest.config.ts`](../vitest.config.ts)). Type check: `npm run typecheck`. All tests use **in-memory fakes** (fake JSON-RPC, fake application backend and `fetch`, locally generated ES256 keys with an injected key set). They are reproducible local evidence and prove nothing about a live chain, a real backend, a real authorization server, a third-party MCP host or a transaction.

| Directory | Proves | README |
| --- | --- | --- |
| `contracts/` | HTTP surface, MCP `2026-07-28` path through the real SDK, catalog and schema publication, strict inputs, tool semantics, examples, version and reference grammar single-sourcing | [contracts](contracts/README.md) |
| `security/` | Token and header denial, startup configuration, caller hand-off, backend egress and credential confidentiality, policy table and matrix, composition wiring, redaction and audit | [security](security/README.md) |
| `integration/` | Adapter contract, error mapping, execute ambiguity matrix, chain reader and ABI/pin provenance, limiter and gates, end-to-end composition | [integration](integration/README.md) |
| `helpers/` | Shared fakes and fixtures: `auth-fixtures`, `backend-fake`, `chain-fake-rpc`, `chain-assert`, `e2e-stack`, `tool-fakes`, `tool-examples` | |

Row-by-row mapping to attacks and what cannot be proven inside MCP: [docs/testing/NEGATIVE_TEST_MATRIX.md](../docs/testing/NEGATIVE_TEST_MATRIX.md). Every blocked case asserts zero chain and backend calls. When reporting a run, state the exact tree, Node version, command and counts (a snapshot is in the root [README](../README.md)).
