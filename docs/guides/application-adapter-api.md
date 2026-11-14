# Application Adapter API v1

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment.
>
> **`DESIGN_PROPOSAL` throughout.** No application implements this contract today: neither Sinera (`sinera-app` HEAD `84bb13c`) nor ATP Dashboard Client (HEAD `c1608a7`) exposes it. Nothing on this page creates a route, role, table, credential or execution path in any application. The MCP-side client is `IMPLEMENTED_TESTED` against fakes only.

Audience: application backend owners deciding whether and how to let the ATP MCP Server call them. Machine-readable contract: [`schemas/application-adapter-api-v1.openapi.json`](../../schemas/application-adapter-api-v1.openapi.json) (OpenAPI 3.1, version `1.0.0-proposal`). Client implementation: [`src/adapters/app/`](../../src/adapters/app/).

Reading order: [Authorization](authorization.md) → this page → [Security model](security-model.md).

## Why it exists

MCP must not own accounts, jobs, idempotency or signing, and it must never call the Sinera signer's `POST /attempts {jobId, leaseToken}` (that endpoint is private to Sinera's backend, and the lease must never reach MCP or a model). So MCP needs a narrow, reviewed, service-to-service surface on the **owning backend**, which resolves the caller to an account, decides job ownership and runs its own existing claim, session check, simulation, signer hand-off and reconciliation. This API is that surface; MCP stays a thin, fail-closed client.

## Transport and authentication

| Item | Rule |
| --- | --- |
| Base | One origin per application, configured by the MCP operator (`ATP_MCP_<APP>_BACKEND_URL`); https (http only for localhost); no path; no redirects are followed |
| Paths | Exactly five, all `POST` with a JSON body: `/atp-mcp/v1/sessions/resolve`, `/atp-mcp/v1/jobs/attempt`, `/atp-mcp/v1/jobs/simulate`, `/atp-mcp/v1/jobs/execute`, `/atp-mcp/v1/jobs/result` |
| Authentication | `Authorization: Bearer <per-application service credential>` issued by the backend to the MCP deployment. One credential per application, never shared, never the user's OAuth token (which MCP does not forward) |
| Other headers | `Content-Type: application/json`, `Accept: application/json`, `X-ATP-MCP-Request-Id`: the MCP request's correlation id (the same value the MCP client receives in `X-Correlation-Id`), for logs only. These are the only outbound headers |
| Deadlines | MCP waits 10 s for the whole exchange and reads at most 64 KiB; response content type must be `application/json` (UTF-8) |
| Retries | **None**, on any operation. MCP never re-sends `jobs/execute` |

## Operations

Every request body is `{ caller, <reference> }` with `caller = { issuer, subject, clientId }` (visible ASCII without spaces, 1-255 characters each: the same `CALLER_IDENTITY_PATTERN` the token verifier enforces). The caller assertion is **not a credential**; the backend must map it to an account with its own linking records and must not accept tenancy, Root, wallet or action fields from the request (the schemas have `additionalProperties: false`).

| Operation | Path | Request | 200 response |
| --- | --- | --- | --- |
| `resolveSession` | `/sessions/resolve` | `{ caller, sessionRef }` | `SessionBinding` `{ sessionRef, chainId, sessionId }` |
| `getExecutionAttempt` | `/jobs/attempt` | `{ caller, jobRef }` | `JobObservation` |
| `simulateAuthorizedAction` | `/jobs/simulate` | `{ caller, jobRef }` | `PreflightObservation` |
| `requestAuthorizedExecution` | `/jobs/execute` | `{ caller, jobRef, requestId }` | `JobObservation` |
| `getExecutionResult` | `/jobs/result` | `{ caller, jobRef }` | `JobObservation` |

Types:

| Type | Fields |
| --- | --- |
| `JobObservation` | `jobRef`, `action` (`PAY` \| `ACCEPT`), `kind` (`QUEUED`, `HELD`, `SUBMITTED`, `RECONCILIATION_REQUIRED`, `CONFIRMED`, `NO_EFFECT`, `REJECTED`), `upstreamCode` (`^[A-Z][A-Z_]{2,63}$`, the producer's own code), `atomId` (32-byte hex or null), `transactionHash` (32-byte hex or null), `observedAt` (RFC 3339 with offset). `CONFIRMED` requires a non-null `transactionHash`. |
| `PreflightObservation` | `jobRef`, `action`, `wouldSucceed`, `checks` (at most 32 of `{ name, passed, code }`), `observedAt`. `wouldSucceed: true` requires at least one check and every check passed. |
| `SessionBinding` | `sessionRef`, `chainId` (must be the pinned chain, otherwise MCP refuses), `sessionId` (32-byte hex) |
| Reference grammar | `jobRef`, `sessionRef`: 1-128 characters; `requestId`: 8-128; dot-separated segments of `[A-Za-z0-9_:-]`, first character alphanumeric, no empty segment. The same patterns are used by the tool schemas and are asserted identical to the OpenAPI `pattern` strings by tests. |

## Backend obligations (MUST)

Quoted from the contract; MCP can enforce only the response side.

1. Resolve `caller` to an account server-side; never trust tenancy, Root, wallet or action from the request.
2. A reference **not owned** by the resolved account and one that **does not exist** are indistinguishable: both return `403 REFERENCE_NOT_ACCESSIBLE` with identical body and comparable latency.
3. `jobs/execute` is **idempotent per job**: repeating it returns the same authoritative `JobObservation` and never creates a second claim, attempt or commercial intent. `requestId` is a replay key only; reuse with a different `jobRef` is `409 REQUEST_ID_CONFLICT` with no effect.
4. Responses never contain lease tokens, calldata, signatures, private keys, provider or internal ids, raw upstream bodies or stack traces, and use exactly the schemas above (no extra properties).
5. An unknown or ambiguous outcome is `kind: RECONCILIATION_REQUIRED` (or `409 RECONCILIATION_REQUIRED`), **never** `NO_EFFECT`.
6. Every 200 response echoes the requested `jobRef` / `sessionRef` exactly; MCP treats a mismatch as a confused-deputy signal and rejects it.
7. No redirects; `application/json` UTF-8; at most 64 KiB.

## Error envelope and how MCP maps it

Errors are `{ "error": { "code", "retryable" } }`. Each code is bound to exactly one HTTP status; a mismatched pair, an unknown code, an extra field or a non-envelope error body is treated as an invalid response. Table from [`src/adapters/app/contract.ts`](../../src/adapters/app/contract.ts):

| Code | HTTP | MCP result on read operations | On `jobs/execute` |
| --- | --- | --- | --- |
| `INVALID_REQUEST` | 400 | `INVALID_INPUT / BACKEND_REQUEST_INVALID` | same |
| `SERVICE_UNAUTHENTICATED` | 401 | `DEPENDENCY_UNAVAILABLE / BACKEND_SERVICE_AUTH_FAILED` (MCP's credential failed, not the user's) | same |
| `SERVICE_FORBIDDEN` | 403 | `DEPENDENCY_UNAVAILABLE / BACKEND_SERVICE_AUTH_FAILED` | same |
| `CALLER_NOT_LINKED` | 403 | `FORBIDDEN / CALLER_NOT_LINKED` | same |
| `REFERENCE_NOT_ACCESSIBLE` | 403 | `FORBIDDEN / REFERENCE_NOT_ACCESSIBLE` | same |
| `REQUEST_ID_CONFLICT` | 409 | `INVALID_INPUT / REQUEST_ID_REUSED` | same |
| `STALE_STATE` | 409 | `STALE_STATE / BACKEND_STALE_STATE` | same |
| `RECONCILIATION_REQUIRED` | 409 | `RECONCILIATION_REQUIRED / BACKEND_RECONCILIATION_REQUIRED` | same |
| `BLOCKED_INTEGRATION` | 422 | `BLOCKED_INTEGRATION / BACKEND_BLOCKED_INTEGRATION` | same |
| `BLOCKED_AUTHORITY` | 422 | `BLOCKED_AUTHORITY / BACKEND_BLOCKED_AUTHORITY` | same |
| `BLOCKED_POLICY` | 422 | `BLOCKED_POLICY / BACKEND_BLOCKED_POLICY` | same |
| `RATE_LIMITED` | 429 | `RATE_LIMITED / BACKEND_RATE_LIMITED` (retry-safe only if `retryable`) | same |
| `INTERNAL_ERROR` | 500 | `DEPENDENCY_UNAVAILABLE / BACKEND_UNAVAILABLE` | `RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN` |
| `UNAVAILABLE` | 503 | `DEPENDENCY_UNAVAILABLE / BACKEND_UNAVAILABLE` | `RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN` |

`retryable` is true only if repeating the identical request is proven to have no additional effect; it can only lower, never raise, what MCP reports as `retrySafe`. On `jobs/execute`, MCP never reports `retrySafe: true`.

Other failures (timeout, abort, network error, redirect, foreign origin, wrong content type, oversized or non-JSON body, schema violation) are `DEPENDENCY_UNAVAILABLE` (retry-safe) on reads and `RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN` on execute.

## Proposed Sinera state mapping (`DESIGN_PROPOSAL`)

For the Sinera owners to confirm; producer state names were read from migrations `20261103160000`, `20261104100000` and `20261105100000`. The latest attempt for the job and action wins over job state.

| Producer evidence | `kind` |
| --- | --- |
| job `CLAIMED`, no attempt row | `QUEUED` |
| job `HELD` (including `RETRY_LIMIT`), no open or confirmed attempt | `HELD` |
| attempt `RECORDED` or `SUBMITTED` | `SUBMITTED` |
| attempt `AMBIGUOUS` | `RECONCILIATION_REQUIRED` |
| attempt `FAILED` not yet reconciled to `NO_EFFECT` | `RECONCILIATION_REQUIRED` (`FAILED` alone does not prove no effect) |
| attempt `CONFIRMED` (transaction hash set) | `CONFIRMED` |
| attempt `NO_EFFECT` (directly or after reconciliation) | `NO_EFFECT` |
| backend refused the job (not eligible, not approved, revoked binding, kill switch) without an attempt | `REJECTED` |

Precedence when evidence conflicts: `RECONCILIATION_REQUIRED` > `CONFIRMED` > `SUBMITTED` > `NO_EFFECT` > `HELD` > `QUEUED`. The mapping covers only the documented routes PAY (`executeCreate`) and ACCEPT (`acceptOriginalWithSession`).

## What MCP guarantees in return

| Guarantee | Evidence (local tests, fake backend) |
| --- | --- |
| Constant paths only on the configured origin; no caller-supplied string reaches the URL, a header name or the method | `tests/security/egress-backend.test.ts` |
| The inbound MCP bearer is never forwarded; the body carries exactly `{issuer, subject, clientId}` plus validated references | `tests/security/egress-backend.test.ts`, `tests/integration/backend-http.test.ts` |
| Malformed references and caller fields are rejected before any request | `tests/integration/backend-http.test.ts` |
| No retry on any operation; exactly one outbound request per tool call | `tests/integration/backend-execute.test.ts`, `backend-errors.test.ts` |
| Strict response validation: an unknown field is a failure, the echoed reference must match, `CONFIRMED` needs a hash | `tests/integration/backend-http.test.ts` |
| An unknown outcome of `jobs/execute` is never reported as no effect | `tests/integration/backend-execute.test.ts` |
| The service credential never appears in errors, logs or object inspection | `tests/security/egress-backend.test.ts` |
| With no backend configured every operation is `BLOCKED_INTEGRATION` with zero I/O | `tests/integration/backend-http.test.ts` |

## What stays with the backend (cannot be proven by MCP)

Account resolution and tenant isolation; job approval and Root binding; session and action checks; idempotency and claims; the signer hand-off; reconciliation and the decision that a retry is safe; the kill switch. Their correctness is evidenced only by the application's own tests and release process.

## Checklist before an application is configured in MCP

1. Backend implements the five operations to the schemas and obligations above, with a per-MCP-deployment credential and an ATP machine scope.
2. Owners have reviewed and approved the contract, the state mapping and the account-linking rule for `{issuer, subject, clientId}`.
3. Contract tests pass on the backend side, including cross-tenant denial indistinguishable from nonexistence, idempotent execute and ambiguous-outcome reporting.
4. The MCP operator sets `ATP_MCP_<APP>_BACKEND_URL` / `_TOKEN` (see [Configuration](configuration.md)). Gates stay OFF until the release gates allow otherwise.
