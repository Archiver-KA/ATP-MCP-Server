# Tool Reference

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment. Status: `IMPLEMENTED_TESTED` locally (in-memory fakes); not deployed.

Reading order: [Getting started](getting-started.md) → this page → [Authorization](authorization.md).

Authoritative, machine-readable definitions: [`schemas/tools/catalog.json`](../../schemas/tools/catalog.json) and the per-tool `*.input.json` / `*.output.json` files (generated; JSON Schema draft 2020-12). Behaviour: [`src/tools/handlers.ts`](../../src/tools/handlers.ts). Protocol-level summary: [docs/protocol/TOOL_CATALOG.md](../protocol/TOOL_CATALOG.md).

## Conventions

| Topic | Rule |
| --- | --- |
| Catalog | Six fixed tools, identical `tools/list` for every caller (catalog version `1.0.0`). Authorization is evaluated per call. |
| Arguments | Strict objects; unknown fields are rejected. Hex is lowercase. Identifier fields are bounded and anchored. No argument selects an application, tenant, Root, wallet, action, amount, URL or raw on-chain session id. |
| Reference grammar | `jobRef`, `sessionRef` and `requestId` are opaque: dot-separated segments of `[A-Za-z0-9_:-]`, first character alphanumeric, no empty segment, at most 128 characters (`requestId`: 8-128). A UUID is a valid `requestId`. |
| Success | `isError` absent; `structuredContent` matches the tool's output schema; `content[0].text` is the compact JSON of the same object. |
| Failure | `isError: true`; `structuredContent` is exactly `{ status: "ERROR", error: { category, reasonCode, retrySafe, correlationId } }`. No upstream text, stack or argument echo. Quote the `correlationId` to the operator. |
| Evidence | Chain-derived results carry `evidence` with `finality: "FINALIZED"` (chain-consensus finality of the observation block, **not** the ATP `AtomState` `FINALIZED`). |
| Observations | Every result is an observation. None is a permission, an approval or a settlement claim. |
| Scopes and gates | Exact scope string per tool; PREFLIGHT and EXECUTE additionally need an operator gate that is OFF by default. See [Authorization](authorization.md). |

Summary:

| Tool | Scope | Gate | Backend |
| --- | --- | --- | --- |
| [`atp_get_atom`](#atp_get_atom) | `atp:read` | none | no |
| [`atp_get_delegation_session`](#atp_get_delegation_session) | `atp:read` | none | yes |
| [`atp_get_execution_attempt`](#atp_get_execution_attempt) | `atp:read` | none | yes |
| [`atp_simulate_authorized_action`](#atp_simulate_authorized_action) | `atp:preflight` | `ATP_MCP_PREFLIGHT_ENABLED_APPS` | yes |
| [`atp_request_authorized_execution`](#atp_request_authorized_execution) | `atp:execute` | `ATP_MCP_EXECUTION_ENABLED_APPS` | yes |
| [`atp_get_execution_result`](#atp_get_execution_result) | `atp:read` | none | yes |

"Backend" means the application backend of the caller's own application (chosen from the client registry). If none is configured, the answer is `BLOCKED_INTEGRATION`. **Today no application implements the contract**, so against any real deployment the five backend-dependent tools can only answer `BLOCKED_INTEGRATION` until an application ships the [adapter API](application-adapter-api.md).

## atp_get_atom

**Purpose.** Read one Atom from the pinned `AtomCore` at the chain's finalized block and return its recorded facts with block evidence.

| | |
| --- | --- |
| Arguments | `chainId` (integer, must be the pinned chain, `97`), `atomCore` (20-byte hex, must be the pinned `AtomCore`), `atomId` (32-byte hex) |
| Scope / gate | `atp:read` / none |
| Calls | Chain reader only; no backend |

**Result.**

| `status` | Fields | Meaning |
| --- | --- | --- |
| `FOUND` | `atom`, `evidence` | `atom`: `atomId`, `state` (`PENDING_ACCEPTANCE`, `PENDING_REACCEPTANCE`, `ACTIVE`, `DISPUTED`, `FINALIZED`), `terminalOutcome`, `configId`, `completionMode`, `rootBuyer`, `rootSeller`, `objectRef`, `assetId` (32-byte hex), `quantity` (decimal string), `disputeOpeningMode`, `disputeOpened`, `finalized`, `finalizationRoute`, `finalizedBy`, `finalizedAt`, `sellerShareBps` |
| `NOT_FOUND` | `atomId`, `evidence` | `AtomCore` reported `AtomNotFound` for exactly this id at the evidence block |

**Errors.** `UNSUPPORTED_DEPLOYMENT` (`CHAIN_NOT_PINNED`, `ATOM_CORE_NOT_PINNED`, refused before any chain call; `CHAIN_ID_MISMATCH`, `RUNTIME_HASH_MISMATCH`, `ATOM_CONFIG_NOT_PINNED`, ... from the reader), `STALE_STATE` (finalized block older than 120 s, in the future, or replaced during the read; retry-safe), `DEPENDENCY_UNAVAILABLE` (RPC failure, timeout, malformed or inconsistent answer; retry-safe), `INVALID_INPUT`, `FORBIDDEN`, `RATE_LIMITED`.

**Does prove.** At the evidence block (finalized, pinned by hash), the pinned contracts' runtime code matched the pin, and `AtomCore` returned these values.
**Does not prove.** That a payment settled, that an application order exists, that any permission exists, or anything about a later block. `NOT_FOUND` is only "not at that block". All of this is verified against a fake RPC only; a live read has never been performed (`UNVERIFIED`).

## atp_get_delegation_session

**Purpose.** Resolve an application-issued `sessionRef` through the caller's own application, then read that `DelegationManager` session at the finalized block.

| | |
| --- | --- |
| Arguments | `sessionRef` |
| Scope / gate | `atp:read` / none |
| Calls | Backend `resolveSession`, then chain reader |

Raw on-chain session ids are **not accepted**: which sessions a caller may see is an application decision. The backend's binding must echo the same `sessionRef` and name the pinned chain, otherwise the call fails before any chain read.

**Result.** `FOUND` (`sessionRef`, `session`, `evidence`) or `NOT_FOUND` (`sessionRef`, `sessionId`, `evidence`). `session` carries `sessionId`, `root`, `delegate`, `configId`, `settlementToken`, `actionMask` and the decoded `actions` (subset of `BUY_CREATE_AND_ESCROW`, `SELL_ACCEPT_ORIGINAL`, `SELL_PROPOSE_REVISION`, `BUY_REACCEPT_TERMS`, `BUY_CONFIRM_COMPLETION`), `completionModeMask`, `lifetime`, `validUntil`, `active`, `sessionEpoch`, `rootEpoch`, `epochCurrent`, the caps (`maxPerAtom`, `maxPerPeriod`, `lifetimeCap`, `periodSeconds`, `lifetimeSpent`, `maxQuantity`, `minGrossValue`) and the scopes (`profileScope`, `counterpartyScope`, `objectScope`, `assetScope` as 32-byte hex).

**Errors.** `FORBIDDEN` (`CALLER_NOT_LINKED`, `REFERENCE_NOT_ACCESSIBLE`: an unowned and a nonexistent reference are indistinguishable), `BLOCKED_INTEGRATION`, `UNSUPPORTED_DEPLOYMENT` (`SESSION_CHAIN_NOT_PINNED`, `UNKNOWN_SESSION_ACTION_BIT`, `SESSION_ACTION_MASK_EMPTY`, `UNKNOWN_COMPLETION_MODE_BIT`, `SESSION_CONFIG_NOT_PINNED`), `STALE_STATE`, `DEPENDENCY_UNAVAILABLE`, `INVALID_INPUT`, `RATE_LIMITED`.

**Does prove.** The recorded on-chain terms and activity at the evidence block. Zero caps are reported verbatim and **not interpreted** (per-Atom zero differs from disabled period/lifetime caps).
**Does not prove.** That an action is allowed now, that a job is approved, or that the signer would send. A revocation that is not yet finalized is not visible. `active` and `epochCurrent` describe the chain at the block only.

## atp_get_execution_attempt

**Purpose.** Return what the owning application ledger reports about one approved job.

| | |
| --- | --- |
| Arguments | `jobRef` |
| Scope / gate | `atp:read` / none |
| Calls | Backend `getExecutionAttempt` |

**Result.** `{ status: "OBSERVED", source: "APPLICATION_LEDGER", job }` where `job` is `{ jobRef, action (PAY | ACCEPT), kind, upstreamCode, atomId | null, transactionHash | null, observedAt }`. `kind` is one of `QUEUED`, `HELD`, `SUBMITTED`, `RECONCILIATION_REQUIRED`, `CONFIRMED`, `NO_EFFECT`, `REJECTED`. The echoed `jobRef` must equal the request or the call fails (`BACKEND_RESPONSE_MISMATCH`).

**Errors.** `FORBIDDEN`, `BLOCKED_INTEGRATION`, `DEPENDENCY_UNAVAILABLE` (`BACKEND_*`), `STALE_STATE`, `INVALID_INPUT`, `RATE_LIMITED`.

**Does prove.** What the application's ledger said at `observedAt`.
**Does not prove.** Canonical ATP state. Ledger state is not chain state; `SUBMITTED` is not finalized; `CONFIRMED` is a ledger claim (use `atp_get_execution_result` for readback).

## atp_simulate_authorized_action

**Purpose.** Ask the owning backend to re-check and simulate the exact action of one approved job.

| | |
| --- | --- |
| Arguments | `jobRef` |
| Scope / gate | `atp:preflight` / `ATP_MCP_PREFLIGHT_ENABLED_APPS` must list the caller's application |
| Calls | Backend `simulateAuthorizedAction` |

**Result.** `{ status: "OBSERVED", source: "APPLICATION_BACKEND_SIMULATION", authorizes: false, preflight }` with `preflight = { jobRef, action, wouldSucceed, checks: [{ name, passed, code }], observedAt }`. `wouldSucceed: true` is only accepted with at least one check and all checks passed; any unknown field in the backend answer (for example calldata) fails closed.

**Errors.** `BLOCKED_POLICY / PREFLIGHT_DISABLED` (gate off; zero backend calls), `FORBIDDEN`, `BLOCKED_INTEGRATION`, `BLOCKED_AUTHORITY`, `DEPENDENCY_UNAVAILABLE`, `STALE_STATE`, `INVALID_INPUT`, `RATE_LIMITED`.

**Does prove.** The backend's simulation outcome at `observedAt`.
**Does not prove.** That execution is authorized, that it will succeed on-chain, or that funds, allowance or inventory exist later. Execution re-checks everything. `authorizes` is always `false`.

## atp_request_authorized_execution

**Purpose.** Ask the owning backend to execute one job it already approved, identified only by `jobRef`, with a caller-generated replay identifier.

| | |
| --- | --- |
| Arguments | `jobRef`, `requestId` (opaque, 8-128 characters; a UUID works) |
| Scope / gate | `atp:execute` / `ATP_MCP_EXECUTION_ENABLED_APPS` must list the caller's application |
| Calls | Backend `requestAuthorizedExecution`, exactly once, never retried by the server |

The tool accepts **no** amount, payee, wallet, token, transaction data or signature. `requestId` is a replay key only; it is not the ATP `intentSalt` and not the application's lease. Uniqueness of the business effect is the backend ledger's obligation.

**Result.** `{ status: "OBSERVED", source: "APPLICATION_LEDGER", requestId, job }`: the ledger observation at request time, **never a success claim**.

**Errors.** `BLOCKED_POLICY / EXECUTION_DISABLED` (gate off; zero backend calls), `FORBIDDEN`, `BLOCKED_INTEGRATION`, `BLOCKED_AUTHORITY`, `BLOCKED_POLICY`, `INVALID_INPUT` (including `REQUEST_ID_REUSED`), `STALE_STATE`, `RATE_LIMITED`, and above all **`RECONCILIATION_REQUIRED`**: any timeout, abort, network error, 5xx, invalid or mismatching backend answer after the request may have left the server is `RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN` with `retrySafe: false`. It is never "no effect".

**Provably not sent vs. outcome unknown.** A failure the adapter raises before it invokes `fetch` (the `PRE_SEND_REASON_CODES` in [`src/core/errors.ts`](../../src/core/errors.ts): `DEPENDENCY_UNAVAILABLE / EXECUTION_NOT_SENT` for a call cancelled before dispatch, `DEPENDENCY_UNAVAILABLE / CALLER_ASSERTION_INVALID`, `INVALID_INPUT / JOB_REF_INVALID` or `REQUEST_ID_INVALID`) keeps its own category, still with `retrySafe: false`: nothing reached the backend. Every other `DEPENDENCY_UNAVAILABLE` and every unclassified failure on this path is `RECONCILIATION_REQUIRED`.

**What a caller does on `RECONCILIATION_REQUIRED`.** Do not send the request again as if nothing happened. Read `atp_get_execution_attempt` / `atp_get_execution_result` for the same `jobRef`, and escalate to the application owner; only the backend can establish `NO_EFFECT` and decide that a retry is safe.

**Does prove.** That the backend returned this observation.
**Does not prove.** That a transaction was sent, mined or finalized.

## atp_get_execution_result

**Purpose.** Return the ledger observation for one job and, only when the ledger reports `CONFIRMED` with an Atom id, an independent `AtomCore` readback at the finalized block.

| | |
| --- | --- |
| Arguments | `jobRef` |
| Scope / gate | `atp:read` / none |
| Calls | Backend `getExecutionResult`, then chain reader if `CONFIRMED` with an `atomId` |

**Result.** `{ status: "OBSERVED", source: "APPLICATION_LEDGER", job, chainReadback }`.

| `chainReadback.status` | Meaning |
| --- | --- |
| `ATOM_OBSERVED` (`atom`, `evidence`) | The Atom exists on `AtomCore` at the finalized evidence block. **The only canonical evidence of the Atom.** |
| `ATOM_NOT_OBSERVED_AT_FINALIZED_BLOCK` (`atomId`, `evidence`) | The ledger says confirmed but the Atom is not there at that block. Do not treat the job as done. |
| `UNAVAILABLE` (`reasonCode`) | The readback failed; the ledger claim stands un-upgraded. |
| `NOT_PERFORMED` (`reasonCode`: `LEDGER_KIND_NOT_CONFIRMED` or `LEDGER_HAS_NO_ATOM_ID`) | No readback was attempted. |

A chain failure never fails the whole call and never upgrades a ledger claim.

**Errors.** As for `atp_get_execution_attempt`.

**Does prove.** With `ATOM_OBSERVED`, the Atom's recorded state at the evidence block. Even then it says nothing about settlement beyond the Atom's own `state` and `terminalOutcome`. `ATOM_OBSERVED` proves that the Atom the ledger named exists at the finalized block, not that this job's transaction created it.
**Does not prove.** That a ledger `CONFIRMED` without `ATOM_OBSERVED` is real; that `SUBMITTED` is finalized; that ATP `AtomState` `FINALIZED` and chain finality are the same thing.

## Error result reference

| Field | Values |
| --- | --- |
| `category` | `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_INPUT`, `UNSUPPORTED_PROTOCOL`, `UNSUPPORTED_DEPLOYMENT`, `BLOCKED_INTEGRATION`, `BLOCKED_AUTHORITY`, `BLOCKED_POLICY`, `STALE_STATE`, `RECONCILIATION_REQUIRED`, `RATE_LIMITED`, `DEPENDENCY_UNAVAILABLE` |
| `reasonCode` | Upper snake case, 3-64 characters, a stable machine code; never free text |
| `retrySafe` | `true` only where repeating the identical request is proven to have no additional effect (pure reads, rate limiting). Never `true` for execution. |
| `correlationId` | Server-generated; also in the `X-Correlation-Id` response header and in the audit log |

Troubleshooting by category: [Operations](operations.md#troubleshooting-by-error-category).
