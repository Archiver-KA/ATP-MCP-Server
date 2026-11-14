# Verification Strategy

**Status (2026-11-13):** 31 test files / 1075 tests pass locally (`npx vitest run`, Node v22.23.4, vitest 5.1.0), and `npx tsc -p tsconfig.json --noEmit` exits 0. This is a snapshot; re-run to refresh. The tests use **in-memory fakes only**: a fake JSON-RPC, a fake application backend and locally generated tokens. They do not prove a live chain read, an application integration, runtime compatibility with any third-party host, or execution on a testnet. Follow [NEGATIVE_TEST_MATRIX.md](NEGATIVE_TEST_MATRIX.md), which marks every row `IMPLEMENTED_TESTED`, `PARTIAL` or `NOT PROVABLE IN MCP` and names the test file.

| Directory | Files | Proves |
| --- | --- | --- |
| [`tests/contracts/`](../../tests/contracts/README.md) | 8 | HTTP surface and discovery, the 2026-07-28 path through the real SDK handler, tool catalog and schema publication, strict inputs, tool semantics, example snapshots, version and reference-grammar single-sourcing |
| [`tests/security/`](../../tests/security/README.md) | 8 | Token and header denial, config validation, caller hand-off, backend egress and credential confidentiality, policy matrix and table, composition wiring, redaction and audit |
| [`tests/integration/`](../../tests/integration/README.md) | 13 | Application adapter contract, error mapping and the execute ambiguity matrix, chain reader (atoms, sessions, failures), ABI and deployment-pin provenance, limiter and gates, end-to-end composition (reads, execution, rate-limit charging, Node entry) |
| `tests/helpers/` | | Fakes and fixtures shared by the suites |

Verify independently: official MCP 2026-07-28 transport (in process), schema conformance, OAuth resource audience, application isolation on MCP's side, ATP scope decoding and state guards on the read path, signer separation (absence of any signer path), ambiguous transaction mapping, finality handling against a fake RPC, logging redaction and gates. Items outside MCP (backend idempotency, signer policy, real reorgs, Privy ambiguity, tenant isolation inside a backend) are listed as such in the matrix.

Required evidence per reported run: exact commit or tree state, dependency lock hash, command, Node version, test counts, and, for any live check, the deployment manifest, fixture ID and source block hash. A mocked successful read or synthetic `eth_call` does not prove execution or settlement.
