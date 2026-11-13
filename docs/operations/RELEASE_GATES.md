# Release Gates

A documentation commit, green test run or successful RPC simulation does **not** authorize payments. This file owns the status of each gate for this repository. Status as of **2026-11-13**.

| Gate | Mandatory evidence | Status | Evidence behind the status / what is missing |
| --- | --- | --- | --- |
| G0 Documentation | Source register, architecture and Code Agent guide | **DONE** | Documents aligned to the implemented code on 2026-11-13; [source register](../research/SOURCE_REGISTER.md) lists inspected revisions. |
| G1 Protocol | Locked official TS SDK v2, MCP 2026-07-28 conformance, OAuth tests | **PARTIAL** | Done: exact-pinned lockfile (`@modelcontextprotocol/server` 2.4.0); real SDK handler + SDK client 2.4.0 in process; OAuth resource-server denial tests, all `IMPLEMENTED_TESTED` locally ([MCP_COMPATIBILITY](../protocol/MCP_COMPATIBILITY.md)). Missing: a recorded run of an official conformance suite; any third-party host test; OAuth discovery against a real authorization server. |
| G2 Read | Deployment hash/ABI/config, canonical finality, tenant tests | **PARTIAL** | Done: pinned deployment and ABI fragments with offline provenance; reader verified against a fake JSON-RPC (finality, staleness, reorg replacement, hash mismatch, strict decoding). Missing: **a live read of the pinned deployment** (`UNVERIFIED`; the sandbox proxy blocked every BSC testnet RPC); tenant tests against a real backend. |
| G3 Preflight | Reviewed backend approved-job adapter and exact on-chain session checks | **BLOCKED** | MCP side tested against fakes. Missing artefact: an application implementation of Application Adapter API v1 (or an equivalent reviewed contract) with a service credential and machine scope; owner approval. |
| G4 Testnet write | Owner approval, known Root/session, signer self-checks, durable idempotency and E2E chain evidence | **BLOCKED** | MCP side implemented, gated OFF, tested against fakes. Missing: owner authorization; Sinera backend route that claims and hands off to the existing signer; signer release evidence (the 2026-11-03 review was `NO-GO` at that snapshot); durable idempotency proof; any testnet end-to-end run. |
| G5 Two platforms | Dashboard source, separate identity and Root/job verification, adapter contract tests | **BLOCKED** | Dashboard source exists (HEAD `c1608a7`) but has no job ledger, signer, service API or tenant/Root model to bind to. |
| G6 Production | Independent security review, incident drills, controller separation, key management and explicit sign-off | **BLOCKED** | No independent security review; no deployment; ATP upstream records `controller separation = NOT_ACHIEVED`; runbook is a draft; no incident drill; no sign-off. |

Default write capability: **deny** (`ATP_MCP_EXECUTION_ENABLED_APPS` empty, and no backend configured means `BLOCKED_INTEGRATION`). No automatic promotion across environments.

## Evidence to record at each gate

Chain ID, Core and module addresses and runtime hashes (from `src/adapters/chain/deployment.ts` and the live comparison), config ID, ABI source, source commit, finalized block/hash, exact SDK and lockfile hash, Node version, operator, flag state (`ATP_MCP_PREFLIGHT_ENABLED_APPS`, `ATP_MCP_EXECUTION_ENABLED_APPS`), residual risks ([guides/security-model.md](../guides/security-model.md)) and test artefacts. Keep application and signer kill switches independent. Rollback cannot reverse already finalized ATP operations.

## Release checklist for operators (before turning any gate on)

1. The application backend implements and its owners approved Application Adapter API v1; its credential is issued per MCP deployment.
2. A live read of the pinned deployment succeeded from the deployment network (`atp_get_atom` against a known Atom, evidence matches the pin).
3. The `ATP_MCP_CLIENTS` registry contains only reviewed clients; the authorization server issues tokens with audience equal to the resource URL.
4. The egress allow-list matches [deploy/DEPLOYMENT.md](../../deploy/DEPLOYMENT.md).
5. For execution: written owner authorization for the application and the testnet, the backend's kill switch tested, the reconciliation procedure rehearsed.

Do not copy `sinera-agent-signer` secrets into MCP or enable its `SINERA_AGENT_EXECUTION_ENABLED` flag as part of a build. Missing evidence = `NO-GO`.
