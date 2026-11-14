# Durable Job Identity, Attempts and Reconciliation

## Authority and state

The owning application's **job/attempt ledger** is the single source for application execution attempts and idempotency. The signer re-reads and validates the job; the chain is authoritative for Atom creation and state. MCP **does not create a competing execution database** or own nonce/salt/lease lifecycle.

### Conceptual state categories (NOT existing backend enums)

```text
REQUESTED -> VERIFIED -> CLAIMED -> ATTEMPT_RECORDED -> SUBMITTED
    |          |          |            |               |
    +------> BLOCKED      +------> RECONCILIATION_REQUIRED
                                                       |
                           canonical chain evidence -> FINALIZED
                           proven no effect          -> RETRY_ELIGIBLE (backend decision only)
```

These labels describe architectural categories, **not** permission to introduce tables or new status transitions. Existing Sinera signer has its own `DONE`, `HELD`, `RETRY` and `SUBMITTED`, `FAILED`, `AMBIGUOUS` evidence; preserve exact producer semantics when implementing adapters.

## What MCP implements (and what stays with the backend)

`atp_request_authorized_execution` is a thin, single-shot forwarder ([`src/tools/handlers.ts`](../../src/tools/handlers.ts), [`src/adapters/app/http.ts`](../../src/adapters/app/http.ts)). Evidence: `IMPLEMENTED_TESTED` against a fake backend and a fake `fetch`.

| Situation | MCP result | Retry by MCP | Test |
| --- | --- | --- | --- |
| Reference or request id malformed (before any I/O) | `INVALID_INPUT / JOB_REF_INVALID` or `REQUEST_ID_INVALID` (provably not sent; the schema layer rejects malformed arguments first) | none | `integration/backend-http.test.ts`, `integration/backend-presend.test.ts` |
| Caller assertion outside `CALLER_IDENTITY_PATTERN` (unreachable for a verified token: the verifier enforces the same grammar) | `DEPENDENCY_UNAVAILABLE / CALLER_ASSERTION_INVALID`, `retrySafe: false` (provably not sent) | none | `integration/backend-presend.test.ts`, `security/auth-identity-grammar.test.ts` |
| Caller signal already aborted before `fetch` | `DEPENDENCY_UNAVAILABLE / EXECUTION_NOT_SENT`, `retrySafe: false`: a `PRE_SEND_REASON_CODES` failure, which `mapExecuteFailure` passes through instead of widening it to reconciliation. A request cancelled before dispatch makes zero backend calls. | none | `integration/backend-presend.test.ts`, `contracts/tools-semantics.test.ts` |
| Any other `DEPENDENCY_UNAVAILABLE` (e.g. backend `SERVICE_UNAUTHENTICATED` / `SERVICE_FORBIDDEN`) or non-`AtpError` throwable | `RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN`, `retrySafe: false` | none | `integration/backend-presend.test.ts`, `contracts/tools-semantics.test.ts` |
| Timeout, abort mid-flight, timeout while the body streams | `RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN`, `retrySafe: false` | none (one request) | `integration/backend-execute.test.ts` |
| Network error, redirect, foreign origin, wrong content type, oversized or non-JSON body, schema violation, unknown error code | same | none | `integration/backend-execute.test.ts`, `integration/backend-errors.test.ts` |
| Backend 5xx (`INTERNAL_ERROR`, `UNAVAILABLE`) | same | none | `integration/backend-errors.test.ts` |
| Backend answers a different `jobRef` | `RECONCILIATION_REQUIRED` (confused-deputy signal) | none | `integration/backend-http.test.ts`, `contracts/tools-semantics.test.ts` |
| Backend well-formed 4xx (`INVALID_REQUEST`, `CALLER_NOT_LINKED`, `REFERENCE_NOT_ACCESSIBLE`, `REQUEST_ID_CONFLICT`, `STALE_STATE`, `BLOCKED_*`, `RATE_LIMITED`) | the mapped category; **not** reconciliation | none | `integration/backend-execute.test.ts` ("a well-formed explicit 4xx rejection is not reconciliation") |
| Backend answers `kind: RECONCILIATION_REQUIRED` or HTTP 409 `RECONCILIATION_REQUIRED` | returned as the observation / category | none | `integration/backend-execute.test.ts` |
| Backend `AtpError` marked `retrySafe` on the execute path | reported `retrySafe: false` | none | `contracts/tools-semantics.test.ts` |
| Output fails strict validation | `RECONCILIATION_REQUIRED / BACKEND_RESPONSE_INVALID` | none | `contracts/tools-semantics.test.ts` |
| Repeated identical calls | each is forwarded as is; MCP never deduplicates | none | `integration/backend-execute.test.ts` |

The best result MCP can ever report for an execute request is the backend's observation kind. It never reports success, and a subsequent `atp_get_execution_result` adds an independent AtomCore readback only when the ledger says `CONFIRMED` with an Atom id.

### Obligations that remain with the owning backend (not provable here)

1. Idempotency per job: repeating `jobs/execute` for one job returns the same authoritative observation and never creates a second claim, attempt or commercial intent; `requestId` is a replay key only and a reuse with a different `jobRef` is rejected (409 `REQUEST_ID_CONFLICT`).
2. Durable claim and attempt record before any unsafe submission, with the owning ledger's CAS semantics.
3. Signer hand-off through the existing `{jobId, leaseToken}` path, which MCP never sees.
4. Reconciliation of `AMBIGUOUS` / failed attempts against canonical finalized chain evidence, and the only decision that a retry is safe (`NO_EFFECT`).
5. Resolution of the caller to an account, job ownership, Root binding, session and action checks.
6. Responses limited to the closed adapter schemas; unknown or ambiguous outcomes reported as `RECONCILIATION_REQUIRED`, never `NO_EFFECT`.

Full list: [guides/application-adapter-api.md](../guides/application-adapter-api.md). `NO_EFFECT` is the only observation after which a retry may be considered, and that decision is the backend's.

## Uniqueness and effects-before-interactions

- Durable application uniqueness and claim ownership must be serialized before network submission; use the owning ledger's validated transaction/CAS semantics.
- `requestId` is a retried MCP request identifier only. It is **not** equivalent to application job identity, ATP `intentSalt`, transaction nonce or internal signer's `leaseToken`.
- Never assume a timed-out request cancelled the outbound Worker or chain transaction; Worker may continue after caller timeout.
- The existing signer must independently validate its own job and record an attempt before Privy submission.
- On conflict/replay, return the **same authoritative job observation** instead of constructing a new commercial intent.
- Reconciliation is mandatory for `AMBIGUOUS`, partial submission, unknown bundle or reorg; only a proven no-effect result and backend-authorized replay path may allow another attempt.
- Event indexing and webhooks are observation sources. Confirm chain, Core, Atom identity, block hash/finality, expected event and contract readback before reporting completion.
- Clock expiry does not finalize stored ATP state. A timeout transition is itself a protocol call subject to exact authorization.

## Critical failures

| Failure | Allowed MCP result | Forbidden reaction |
| --- | --- | --- |
| Network timeout after worker invocation | `RECONCILIATION_REQUIRED` | Send same payment again |
| Privy returned ambiguous bundle | `RECONCILIATION_REQUIRED` | Treat as revert/no effect |
| Indexer lag after mined tx | `SUBMITTED` / `UNFINALIZED` with evidence | Force state in Dashboard DB |
| Reorg removes unfinalized event | Re-evaluate canonical state; mark evidence stale | Preserve `FINALIZED` from orphaned block |
| Delegation revoked | `BLOCKED_AUTHORITY` | Cache earlier approval or select a different Root |
| Job belongs to other tenant | `FORBIDDEN` (redacted) | Confirm existence or leak job details |

## Tests required

Two concurrent requests; retry across Worker abort; duplicate `requestId` with mismatched body; same business intent with new MCP request ID; revoked session between preflight and send; unknown signer response; replaced bundle; unfinalized→reorg; confirmed Atom after delayed indexer; replay after terminal outcome. Each blocked case has zero extra sends and preserves upstream audit integrity.