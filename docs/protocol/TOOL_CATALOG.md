# MCP Tool Catalog (implemented)

**Status:** `IMPLEMENTED_TESTED` (local; in-memory fakes). Catalog version `1.0.0` (`CATALOG_VERSION` in [`src/tools/catalog.ts`](../../src/tools/catalog.ts)), protocol revision `2026-07-28`. This is the contract of the code in this repository, **not** evidence of a deployed API, an application integration or any permission.

Authoritative machine-readable form: [`schemas/tools/catalog.json`](../../schemas/tools/catalog.json) (per-tool `*.input.json`, `*.output.json`, `error.output.json`, hash in `CATALOG.sha256`). These files are generated; see [AGENTS.md](../../AGENTS.md). Narrative per-tool reference for users: [guides/tool-reference.md](../guides/tool-reference.md).

## Rules (all enforced in code)

- Exactly six tools; fixed names, titles, descriptions and input schemas; `tools/list` is identical for every caller. No `execute_arbitrary`, `send_raw_transaction`, `sign_message`, `fetch_url`, `approve_token` or administrative tool exists, and a test scans the catalog for such names.
- Caller identity, application and scopes come only from the verified token plus the server-side client registry. No input field can select application, tenant, Root, wallet, action, amount, URL or a raw on-chain session id.
- Every chain-derived result carries `evidence` (chain id, deployment id, protocol version, config id, block number/hash/timestamp, `finality: FINALIZED`, `runtimeVerified: true`). A read that cannot establish this fails; there is no weaker success.
- Annotations (`readOnlyHint`, `destructiveHint`, ...) are UI hints, never enforcement.
- A write-capable tool is gated per application by an operator variable that defaults to OFF.
- Every `isError` result has `structuredContent` `{ status: "ERROR", error: { category, reasonCode, retrySafe, correlationId } }` and nothing else (no upstream text, no stack, no argument echo).

## Catalog

| Tool | Risk | Scope | Operator gate | Backend dependency | Rate cost (units) | Input | Success `status` / `source` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `atp_get_atom` | READ | `atp:read` | none | none (chain reader) | 1 | `{chainId, atomCore, atomId}` | `FOUND` or `NOT_FOUND` |
| `atp_get_delegation_session` | READ | `atp:read` | none | `resolveSession` then chain reader | 1 | `{sessionRef}` | `FOUND` or `NOT_FOUND` |
| `atp_get_execution_attempt` | READ | `atp:read` | none | `getExecutionAttempt` | 1 | `{jobRef}` | `OBSERVED` / `APPLICATION_LEDGER` |
| `atp_simulate_authorized_action` | PREFLIGHT | `atp:preflight` | `ATP_MCP_PREFLIGHT_ENABLED_APPS` | `simulateAuthorizedAction` | 3 | `{jobRef}` | `OBSERVED` / `APPLICATION_BACKEND_SIMULATION`, `authorizes: false` |
| `atp_request_authorized_execution` | EXECUTE | `atp:execute` | `ATP_MCP_EXECUTION_ENABLED_APPS` | `requestAuthorizedExecution` | 5 | `{jobRef, requestId}` | `OBSERVED` / `APPLICATION_LEDGER` |
| `atp_get_execution_result` | READ | `atp:read` | none | `getExecutionResult`, then chain reader if ledger says CONFIRMED | 1 | `{jobRef}` | `OBSERVED` / `APPLICATION_LEDGER` plus `chainReadback` |

Sources: [`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts) (scope, gate, backend, cost), [`src/tools/schemas.ts`](../../src/tools/schemas.ts) (schemas), [`src/tools/handlers.ts`](../../src/tools/handlers.ts) (behaviour). Rate cost semantics: [guides/operations.md](../guides/operations.md).

"Backend dependency" is the `ApplicationBackend` method of the caller's own application ([`src/core/ports.ts`](../../src/core/ports.ts)). If the operator configured no backend for that application the answer is `BLOCKED_INTEGRATION`. Today no application implements the contract, so this is the only answer a real deployment could give for the five backend-dependent tools until an application ships the adapter API.

## Result kinds

| Field | Values | Meaning |
| --- | --- | --- |
| `job.kind` | `QUEUED, HELD, SUBMITTED, RECONCILIATION_REQUIRED, CONFIRMED, NO_EFFECT, REJECTED` | Classification of what the owning ledger reported. Not a ledger state; MCP writes nothing. `CONFIRMED` is a ledger claim and is not canonical proof. `SUBMITTED` is not finalized. |
| `job.action` | `PAY`, `ACCEPT` | The only routes the Sinera signer documents (`JOB_ACTIONS` in [`src/core/types.ts`](../../src/core/types.ts)). |
| `chainReadback.status` | `ATOM_OBSERVED`, `ATOM_NOT_OBSERVED_AT_FINALIZED_BLOCK`, `UNAVAILABLE`, `NOT_PERFORMED` | Only `ATOM_OBSERVED` is canonical evidence that the Atom exists at the evidence block. `NOT_PERFORMED` carries `LEDGER_KIND_NOT_CONFIRMED` or `LEDGER_HAS_NO_ATOM_ID`. A chain failure never fails the call and never upgrades the ledger claim. |
| `evidence.finality` | `FINALIZED` | Chain-consensus finality of the observation block (RPC `finalized` tag, pinned by block hash). **Distinct from** the ATP `AtomState` `FINALIZED`. |

## Error categories

Vocabulary: [`src/core/errors.ts`](../../src/core/errors.ts). These are MCP adapter categories, not ATP custom errors, signer statuses or database enums. `retrySafe` is true only where repeating the identical request is proven to have no additional effect (pure reads, rate limiting). Unknown errors are never retry-safe. The execute tool never returns `retrySafe: true`.

| Category | Typical reason codes | Produced by |
| --- | --- | --- |
| `UNAUTHENTICATED` / `FORBIDDEN` (HTTP layer) | `TOKEN_*`, `CLIENT_NOT_REGISTERED`, `SCOPE_INSUFFICIENT` | `src/auth`, `src/app.ts` (HTTP 401/403, not tool results) |
| `FORBIDDEN` (tool layer) | `INSUFFICIENT_SCOPE`, `UNKNOWN_APPLICATION`, `UNKNOWN_TOOL`; from a backend: `CALLER_NOT_LINKED`, `REFERENCE_NOT_ACCESSIBLE` | `authorizeToolCall`, backend envelope |
| `INVALID_INPUT` | `INPUT_SCHEMA_VIOLATION`, `HEX_INVALID`, `ATOM_ID_INVALID`, `SESSION_ID_INVALID`, `REQUEST_ID_REUSED`, `BACKEND_REQUEST_INVALID` | pipeline, chain reader, backend |
| `UNSUPPORTED_PROTOCOL` | reserved; the SDK answers an unsupported protocol version at the HTTP layer (`-32022`) | SDK |
| `UNSUPPORTED_DEPLOYMENT` | `CHAIN_NOT_PINNED`, `ATOM_CORE_NOT_PINNED`, `SESSION_CHAIN_NOT_PINNED`, `EVIDENCE_DEPLOYMENT_MISMATCH`, `CHAIN_ID_MISMATCH`, `RUNTIME_HASH_MISMATCH`, `RUNTIME_CODE_ABSENT`, `PROTOCOL_VERSION_MISMATCH`, `ATOM_CONFIG_NOT_PINNED`, `SESSION_CONFIG_NOT_PINNED`, `UNKNOWN_SESSION_ACTION_BIT`, `UNKNOWN_COMPLETION_MODE_BIT`, `SESSION_ACTION_MASK_EMPTY` | policy precheck, chain reader |
| `BLOCKED_INTEGRATION` | `<APP>_BACKEND_CONTRACT_NOT_CONFIGURED`, `BACKEND_NOT_CONFIGURED`, `BACKEND_BLOCKED_INTEGRATION` | blocked backend, `selectBackend`, backend envelope |
| `BLOCKED_AUTHORITY` / `BLOCKED_POLICY` | `PREFLIGHT_DISABLED`, `EXECUTION_DISABLED` (operator gates); `BACKEND_BLOCKED_AUTHORITY`, `BACKEND_BLOCKED_POLICY` (backend decisions) | `authorizeToolCall`, backend envelope |
| `STALE_STATE` | `FINALIZED_BLOCK_STALE`, `FINALIZED_BLOCK_IN_FUTURE`, `OBSERVATION_BLOCK_REPLACED`, `BACKEND_STALE_STATE` | chain reader, backend |
| `RECONCILIATION_REQUIRED` | `EXECUTION_OUTCOME_UNKNOWN`, `BACKEND_RESPONSE_INVALID`, `BACKEND_RESPONSE_MISMATCH`, `BACKEND_RECONCILIATION_REQUIRED` | execute path only |
| `RATE_LIMITED` | `RATE_LIMIT_EXCEEDED` (tool), `RATE_LIMITED` (HTTP 429), `BACKEND_RATE_LIMITED` | pipeline, transport, backend |
| `DEPENDENCY_UNAVAILABLE` | `CHAIN_RPC_FAILED`, `CHAIN_RPC_TIMEOUT`, `CHAIN_READ_ABORTED`, `CHAIN_RESPONSE_MALFORMED`, `CHAIN_READ_INCONSISTENT`, `CHAIN_UNEXPECTED_REVERT`, `FINALIZED_BLOCK_UNAVAILABLE`, `BACKEND_UNAVAILABLE`, `BACKEND_TIMEOUT`, `BACKEND_UNREACHABLE`, `BACKEND_RESPONSE_INVALID`, `BACKEND_RESPONSE_MISMATCH`, `BACKEND_REFERENCE_MISMATCH`, `BACKEND_SERVICE_AUTH_FAILED`, `OUTPUT_VALIDATION_FAILED`, `CHAIN_RESPONSE_MISMATCH`, `CHAIN_RESPONSE_INVALID`, `REQUEST_CANCELLED`, `UNCLASSIFIED_FAILURE` | adapters, pipeline |

The table is a guide, not a closed list; the code is authoritative. Backend error-code mapping: [guides/application-adapter-api.md](../guides/application-adapter-api.md).

## Execute-path failure mapping

`atp_request_authorized_execution` makes exactly one backend call and never retries. After the call may have left the process, an unknown outcome is never "no effect": any non-`AtpError` throwable, any `DEPENDENCY_UNAVAILABLE`, an invalid or mismatching backend observation, and any timeout/abort/network/5xx become `RECONCILIATION_REQUIRED` with `retrySafe: false` ([`mapExecuteFailure`](../../src/tools/handlers.ts), [`src/adapters/app/http.ts`](../../src/adapters/app/http.ts)). Explicit backend 4xx rejections keep their own category, and so does a failure the adapter provably raised before invoking `fetch` (`PRE_SEND_REASON_CODES` in [`src/core/errors.ts`](../../src/core/errors.ts), e.g. `DEPENDENCY_UNAVAILABLE / EXECUTION_NOT_SENT`), still with `retrySafe: false`. Details: [execution/JOB_AND_RECONCILIATION.md](../execution/JOB_AND_RECONCILIATION.md).

## Example

Synthetic snapshots generated from real calls (not live data): [`examples/`](../../examples/README.md). Request shape:

```json
{
  "tool": "atp_request_authorized_execution",
  "arguments": { "jobRef": "job-synthetic-0001", "requestId": "req-synthetic-0001" }
}
```

Neither a token with `atp:execute` nor an arbitrary `jobRef` authorizes payment. The backend resolves and authenticates the binding afresh and the signer revalidates the session; `requestId` is not the ATP `intentSalt` and not the application's `leaseToken`.

## Acceptance evidence

| Criterion | Test |
| --- | --- |
| Catalog hash stable, served = published, files up to date | [`tests/contracts/tools-catalog.test.ts`](../../tests/contracts/tools-catalog.test.ts) |
| Strict input validation, zero downstream calls on rejection | [`tests/contracts/tools-inputs.test.ts`](../../tests/contracts/tools-inputs.test.ts) |
| Tool semantics, output safety, SUBMITTED vs CONFIRMED vs chain readback, RECONCILIATION_REQUIRED on ambiguity | [`tests/contracts/tools-semantics.test.ts`](../../tests/contracts/tools-semantics.test.ts) |
| Tenant denial, scope, gates, no secret fields, no raw-calldata path | [`tests/security/policy-matrix.test.ts`](../../tests/security/policy-matrix.test.ts), [`tests/security/policy-table.test.ts`](../../tests/security/policy-table.test.ts) |
| Examples equal real invocations and validate against the published schemas | [`tests/contracts/tools-examples.test.ts`](../../tests/contracts/tools-examples.test.ts) |

"Every tool can be disabled without rewriting another platform's state": the two gated tools by operator variable and restart; the READ tools can only be removed by removing the client from the registry or stopping the service (see [operations/INCIDENT_RUNBOOK.md](../operations/INCIDENT_RUNBOOK.md)).
