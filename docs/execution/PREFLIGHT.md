# Exact-Action Preflight — Fail Closed

Preflight is a **read/simulation workflow**, not transaction approval. It must be repeated at submission time by the protected execution path. A passed static test or `eth_call` does not prove token allowance/funds, inventory reservation, eventual settlement, current deadline or authorized execution.

## What `atp_simulate_authorized_action` implements

The MCP tool performs **steps 1 and (indirectly) 2 and 8** of the sequence below, and nothing else:

- Step 1 (authenticated principal): exact `atp:preflight` scope plus the operator gate `ATP_MCP_PREFLIGHT_ENABLED_APPS` ([`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts)).
- Steps 2-9 are delegated: MCP forwards `{caller, jobRef}` to the owning backend's `jobs/simulate` operation and receives a `PreflightObservation` (`wouldSucceed`, named `checks`, `observedAt`). Job resolution, Root binding, session and commercial checks, attempt state and the exact simulation are the backend's. MCP does not run its own simulation and does not read sessions on this path.
- The response is validated strictly: unknown fields (for example calldata) fail closed; `wouldSucceed: true` requires at least one check and every check passed; the echoed `jobRef` must match. The tool result always carries `authorizes: false` ([`src/tools/schemas.ts`](../../src/tools/schemas.ts)).
- A pass is an observation at `observedAt`. It does not authorize execution, does not predict on-chain success and must be repeated by the execution path (step 9).

Tests: `tests/contracts/tools-semantics.test.ts` (simulate), `tests/integration/backend-http.test.ts` (preflight validation), `tests/security/policy-matrix.test.ts`. `IMPLEMENTED_TESTED` against fakes only; no backend implements `jobs/simulate`.

To read the session an approved job relies on, a caller uses `atp_get_delegation_session` (the application resolves an opaque `sessionRef`; MCP then reads the `DelegationManager` session at the finalized block). That read reports facts; it is not a preflight verdict.

## Required sequence (design requirement for the whole workflow)

1. **Authenticated principal:** validate audience-bound MCP caller and app/tenant/tool scope; reject all user-selected privileged application contexts.
2. **Approved job:** owning backend resolves `jobRef` into immutable job identity, commercial terms, Root/Agent binding, action and authorized initiator. Never accept raw parameters as a replacement.
3. **Deployment pin:** confirm chain `97` only if the exact approved deployment manifest matches Core/module addresses, ABI and runtime hashes; record config and finalized block/hash.
4. **Authority:** verify Root-created DelegationManager session for the exact Root, delegate, executor, action bit, token address, counterparty, asset/object profile, time and capped values. Revalidate epoch/revocation and no-expiry constraints; no generic zero-means-unlimited interpretation.
5. **Commercial terms:** check approved terms, signed recipient Root, exact amounts in token base units, payer and refund beneficiary, time windows, accepted revision, asset reservation conditions. CAEM outputs cannot supply missing authorization.
6. **State/time:** read canonical AtomCore state and deadlines at a suitable block. Distinguish eligibility from persisted state; strict `<` versus `>=` time guards.
7. **Existing attempt:** check owning ledger's idempotent claim/attempt and pending/ambiguous submissions; if existing unknown outcome, return `RECONCILIATION_REQUIRED`.
8. **Exact simulation:** simulate the *already compiled* action for the reviewed signer path, at the pinned target; never return general calldata for the model to edit.
9. **Submit gate:** ensure authorized testnet write rollout is active and signer has independent checks; record durable attempt **before** unsafe broadcast.
10. **Observation:** return `QUEUED`/`SUBMITTED`/`RECONCILIATION_REQUIRED`; only return `FINALIZED` after matching chain readback and finality verification.

## Action-specific notes

- PAY: existing Sinera signer requires a valid Root AgentBinding, active session and per-job payee Root; its currently documented PAY path requires `plannedDispute = DISABLED`; do not describe it as general dispute-enabled execution.
- ACCEPT: only a confirmed payment and a `PENDING_ACCEPTANCE` Atom; check `SELL_ACCEPT_ORIGINAL` session and deadline.
- Completion and revision: ATP defines action bits, but the existing Sinera signer does not document their execution route; **not exposed**.

## Failure behavior

Any missing validated fact, disabled operator flag, unknown ABI, stale session, unreviewed platform adapter, authorization mismatch or unclassified downstream error returns `BLOCKED` / `RECONCILIATION_REQUIRED`, with no new broadcast. Do not bypass blockers by lowering policy, changing completion mode, altering Root identity or widening a session.