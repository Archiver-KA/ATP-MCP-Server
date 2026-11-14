# Code Agent Implementation Plan

**State as of 2026-11-13:** M0-M3 are implemented and tested locally (in-memory fakes); M4-M5 are implemented on the MCP side and **blocked** on application backends; M6 is blocked; M7 is partial. No deployment, no live chain read and no testnet execution has occurred. Gate verdicts: [RELEASE_GATES.md](../operations/RELEASE_GATES.md).

| Milestone | Status | Evidence | What unblocks the remainder |
| --- | --- | --- | --- |
| M0 Lock verified sources and dependencies | **Done** | Exact-pinned `package.json` / `package-lock.json`; provenance with sha256 per source in `src/adapters/chain/deployment.ts`; [source register](../research/SOURCE_REGISTER.md) | Nothing; re-verify sources when any upstream revision moves |
| M1 Transport and strict schemas | **Done** (local) | `src/app.ts`, `src/transport/`, `src/tools/`; `tests/contracts/`; generated `schemas/tools/` | A recorded official conformance-suite run and a third-party host test would close G1 |
| M2 OAuth and isolation | **Done** (local) | `src/auth/`, `src/policy/`; `tests/security/` | Validation against a real authorization server and a real JWKS endpoint; tenant isolation proven by a real backend |
| M3 Canonical read tool | **Partially done** | `atp_get_atom` and the chain reader (`src/adapters/chain/`), verified against a fake JSON-RPC and offline-reconstructed runtime hashes; reorg/stale handling tested with a fake | **A live read of the pinned deployment from a network that can reach the BSC testnet RPC** (the sandbox could not). Original acceptance asked for read-only testnet evidence: not met. |
| M4 Reviewed preflight integration | **MCP side done; BLOCKED** | `atp_simulate_authorized_action`, adapter client, OpenAPI proposal; tests against a fake | Sinera implements and approves the adapter API (service route, machine scope, account mapping); decision on how the Sinera backend simulates; no endpoint may be guessed |
| M5 Bounded Sinera testnet execution | **MCP side done, gated OFF; BLOCKED** | `atp_request_authorized_execution`, ambiguity matrix, `tests/integration/backend-execute.test.ts` | Owner authorization; backend route that claims and hands off to the existing signer; signer release evidence; durable idempotency proof; controlled testnet E2E including duplicate and ambiguity cases |
| M6 Dashboard adapter | **BLOCKED** | Dashboard inspected (HEAD `c1608a7`): no job ledger, signer or service API | Dashboard owners build and approve a service API, tenant/Root model, job ledger and executor; separate credentials; cross-app denial tests against it |
| M7 Release operations | **Partially done** | Negative matrix with status and evidence; release-gate file; draft runbook; Dockerfile and deployment plan | Independent security review; deployment attestation; incident drill; monitoring; controller separation (upstream `NOT_ACHIEVED`); signed operator review |

## M0 - Lock verified sources and dependencies (done)

Protocol `2026-07-28`, SDK v2 (`@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/node` 2.1.2), zod 4.6.7, jose 6.2.17, viem 2.57.19, TypeScript 7.0.2, vitest 5.1.0, Node >= 22. Output: dependency record (this file, [MCP_COMPATIBILITY](../protocol/MCP_COMPATIBILITY.md)) and a compiling package. No privileged credentials.

## M1 - Transport and strict schemas (done, local)

Official MCP v2 server over a web-standard app with a Node wrapper; Streamable HTTP in JSON response mode; Host/Origin/body/content-type guards; stable `tools/list`; strict inputs and outputs. No backend calls or writes in the transport.

## M2 - OAuth and isolation (done, local)

Protected-resource validation (issuer, audience/resource, expiry, client, scopes), application resolution from a server-side registry, deny default, separate backend credentials, log redaction. Wrong-audience, wrong-client and cross-application denial tests with zero downstream calls.

## M3 - Canonical read tool (partially done)

One canonical read with a full locator and pinned ABI/runtime/config, block hash and finality. Stale-projection and reorg-replacement handling are tested only against a fake RPC. **The live read is the open item.**

## M4 - Reviewed preflight integration (blocked on Sinera)

Do not invent endpoint names or use the private `/attempts` endpoint. The proposed contract exists as [OpenAPI v1](../../schemas/application-adapter-api-v1.openapi.json); it becomes a binding only when the Sinera owners implement and approve it. Exact-action simulation is the backend's.

## M5 - Bounded Sinera testnet execution (blocked)

**Only after owner approval and G4 evidence.** Initially only the documented PAY/ACCEPT actions; the existing signer independently validates Root/session/Privy policy, simulates, records the attempt and sends. Reconciliation before retry is the backend's. No automatic production promotion.

## M6 - Dashboard adapter (blocked)

Requires audited Dashboard backend capabilities listed in [DASHBOARD_CLIENT.md](../integrations/DASHBOARD_CLIENT.md). Do not copy the Sinera worker token or assume identical business models.

## M7 - Release operations (partial)

Complete [negative matrix](../testing/NEGATIVE_TEST_MATRIX.md) rows that are `PARTIAL`, the [release gates](../operations/RELEASE_GATES.md), secret/policy owner separation, monitoring, a recovery drill and a signed operator review. Keep all write tools disabled until each relevant gate is independently satisfied.

## PR acceptance report

Each change states source SHAs, exact interfaces, changed paths, commands/results (see [AGENTS.md](../../AGENTS.md)), negative proofs, authority unchanged/changed, effects-before-interactions audit, release gate and remaining blockers. If any mandatory input is absent, stop the affected feature as **BLOCKED**.
