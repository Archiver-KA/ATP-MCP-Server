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