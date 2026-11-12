# Proposed MCP Tool Catalog — UNIMPLEMENTED

This is a **versioned interface design**, not a public API, permission statement or evidence of app integration. Final inputs/outputs require exact SDK schema review and both applications' verified contracts.

## Default rules

- Exact descriptive tools; no `execute_arbitrary`, `send_raw_transaction`, `sign_message`, `read_private_key`, `fetch_url`, `approve_token` or administrative convenience tool.
- Fixed tool names and input schemas, no ambient wallet/tenant selection through free-form user fields.
- MCP caller identity comes exclusively from verified authorization context; the application determines the Root and approved job.
- Every result includes an explicit evidence source, read block/finality when chain-derived, and `BLOCKED` or `UNVERIFIED` for missing provenance.
- Tool annotations (read-only / potentially mutating) are UI hints, never enforcement. The server and downstream adapter enforce permissions.
- Any write-capable tool is disabled until a separate owner-authorized release gate passes.

## Candidate inventory

| Name | Risk | Proposed arguments | Source / permission | Blocking condition |
| --- | --- | --- | --- | --- |
| `atp_get_atom` | READ | `{chainId, atomCore, atomId}` | Verified canonical chain reader; authorized tenant visibility | No deployment pin, unsupported Core, no access, unknown finality |
| `atp_get_delegation_session` | READ | `{sessionRef}` | Verified app mapping + finalized on-chain delegation data | Unknown Root binding, sessionRef not authorized |
| `atp_get_execution_attempt` | READ | `{jobRef}` | Owning application ledger | Cross-app, cross-tenant, nonexistent or unowned job |
| `atp_simulate_authorized_action` | PREFLIGHT | `{jobRef}` | Owning backend validates immutable job and exact delegated scope | No approved adapter/job or current session evidence |
| `atp_request_authorized_execution` | EXECUTE | `{jobRef, requestId}` | Owning backend's audited job-claim/submit service | Any missing release gate, no permitted action, unresolved existing attempt |
| `atp_get_execution_result` | READ | `{jobRef}` | Backend-ledger observation + canonical chain reconciliation | Must not invent a finalized outcome from tx submission |

Names are proposed; preserving exact implemented names/inputs after release requires schema versioning. No successful tool call means `ATP success` without canonical evidence.

## Suggested structured error categories

`UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_INPUT`, `UNSUPPORTED_PROTOCOL`, `UNSUPPORTED_DEPLOYMENT`, `BLOCKED_INTEGRATION`, `BLOCKED_AUTHORITY`, `BLOCKED_POLICY`, `STALE_STATE`, `RECONCILIATION_REQUIRED`, `RATE_LIMITED`, `DEPENDENCY_UNAVAILABLE`.

These are **MCP adapter error vocabulary proposals**, not existing ATP custom errors, signer statuses, database enums or actual SDK types. Before use, define mapped deterministic error semantics, redaction and retry eligibility. Unknown errors MUST NOT be marked retry-safe.

## Example payload (illustrative only)

```json
{
  "tool": "atp_request_authorized_execution",
  "arguments": { "jobRef": "opaque-approved-job-reference", "requestId": "caller-generated-replay-key" }
}
```

Neither a token with OAuth write scope nor an arbitrary `jobRef` authorizes payment. The backend must resolve and authenticate the binding afresh and the signer must revalidate current session; `requestId` is not the ATP `intentSalt` and is not the application's `leaseToken`.

## Implementation acceptance

Tool catalog hash stable; exact input/output schema validation; tenant denial tests; no secret fields; no raw-calldata path; causal `jobRef` to backend ledger; `SUBMITTED` versus `FINALIZED` output differentiated; `RECONCILIATION_REQUIRED` on ambiguity; every tool can be disabled without rewriting another platform's state.