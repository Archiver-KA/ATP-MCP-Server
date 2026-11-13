# Sinera App Adapter — Known Source, Unapproved MCP Integration

**Status:** MCP side `IMPLEMENTED_TESTED` against fakes; Sinera side **not implemented** (`BLOCKED`). Inspected locally 2026-11-13 at `/home/user/sinera-app`, read-only, HEAD `84bb13c`.

**Verified source references (reviewed 2026-11-12):**
- [Signer README](https://github.com/Archiver-KA/sinera-app/blob/main/services/sinera-agent-signer/README.md)
- [Signer handler](https://github.com/Archiver-KA/sinera-app/blob/main/services/sinera-agent-signer/src/index.ts)
- [Backend signer client](https://github.com/Archiver-KA/sinera-app/blob/main/supabase/functions/server/sinera-agent-signer-client.ts)
- [Signer security review](https://github.com/Archiver-KA/sinera-app/blob/main/docs/backend/security/AGENT_SESSION_SIGNER_REVIEW_20261103.md)

## What the code actually does

Sinera backend owns the claim and sends **only `{jobId, leaseToken}`** to the internal signer's `POST /attempts` using a configured internal caller token. The Cloudflare Worker authenticates this private request, re-reads its job from a constrained database role, validates Root AgentBinding/session/policy/current chain, simulates and submits through Privy. Its implemented, documented action routes are **PAY** (`SessionExecutor.executeCreate`) and **ACCEPT** (`AtomCore.acceptOriginalWithSession`). It records `SUBMITTED`, `FAILED` or `AMBIGUOUS` evidence and reconciles open attempts.

The documented flags `SINERA_AGENT_EXECUTION_ENABLED` are disabled before operator setup. The 2026-11-03 security review was `NO-GO` at that snapshot; later source additions do **not** by themselves prove its release checklist or feature flags have passed. Deployment and current live behavior are **UNVERIFIED**.

## MCP integration boundary

**DO NOT** point MCP to `/attempts`; do not copy `SINERA_AGENT_SIGNER_CALLER_TOKEN` into MCP; do not pass `leaseToken` to models; do not replicate the signer or grant broad database roles.

A new **explicitly reviewed Sinera backend adapter contract** is required for:
1. Resolving MCP OAuth caller into an authorized Sinera account/tenant and app context.
2. Determining whether a given `jobRef` is an already-approved, Root-bound job owned by that account.
3. Returning sanitized canonical readback / attempt status, not privileged internal secrets.
4. Safely initiating the existing job-claim workflow **only within its existing authority model and with owner approval**.
5. Maintaining application-ledger single-writer semantics and the signer's independent checks.

**No Sinera API route implements this boundary today, and this document does not create one.** Do not enable the signer. The proposed binding is the Application Adapter API v1 below; execution tools stay disabled until the Sinera owners implement and explicitly approve it.

## Required proof / blockers

Current deployment binding; exact application auth credential exchange (not token passthrough); function/RPC source SHA; tenant/Root/job ownership; signed commercial terms; timeout/ambiguous-send reconciliation; duplicate suppression; policy-owner quorum isolation; safe operator kill switch; negative tests. If any is missing: `BLOCKED_INTEGRATION`, zero signer calls.

## Inspected state of sinera-app (2026-11-13, HEAD `84bb13c`)

| Fact | Consequence for MCP |
| --- | --- |
| The signer Worker exposes only `POST /attempts {jobId, leaseToken}` to Sinera's own backend; it supports **PAY** (`executeCreate`) and **ACCEPT** (`acceptOriginalWithSession`). | The only job actions MCP models (`JOB_ACTIONS = PAY, ACCEPT`). MCP never calls this endpoint. |
| User authentication is Privy. | MCP OAuth subjects are not Privy users; mapping `{issuer, subject, clientId}` to a Sinera account is new work for Sinera. |
| There is **no service-to-service route** for reading jobs/attempts, simulating or requesting execution, and **no machine scope** for ATP. | No Sinera backend can answer the adapter API today. With no backend configured every backend-dependent tool answers `BLOCKED_INTEGRATION / SINERA_BACKEND_CONTRACT_NOT_CONFIGURED`. |
| Ledger tables `application_agent_execution_jobs` and `application_agent_execution_attempts` (migrations `20261103160000`, `20261104100000`, `20261105100000`). | The source of the proposed state mapping below. Producer state names were read from those migrations. |

## Application Adapter API v1: the proposed binding (`DESIGN_PROPOSAL`)

MCP implements the **consumer** side of [`schemas/application-adapter-api-v1.openapi.json`](../../schemas/application-adapter-api-v1.openapi.json) in [`src/adapters/app/`](../../src/adapters/app/). Five `POST` operations under `/atp-mcp/v1/`: `sessions/resolve`, `jobs/attempt`, `jobs/simulate`, `jobs/execute`, `jobs/result`. Authentication is one per-application service bearer credential issued by Sinera to the MCP deployment (never the user's OAuth token); `X-ATP-MCP-Request-Id` is a log correlation id only. Companion: [guides/application-adapter-api.md](../guides/application-adapter-api.md).

Proposed mapping from Sinera producer evidence to `JobObservation.kind` (for the Sinera owners to confirm; the latest attempt for the job/action wins over job state):

| Producer evidence | `kind` |
| --- | --- |
| job `CLAIMED`, no attempt row | `QUEUED` |
| job `HELD` (including `RETRY_LIMIT`), no open or confirmed attempt | `HELD` |
| attempt `RECORDED` or `SUBMITTED` | `SUBMITTED` |
| attempt `AMBIGUOUS` | `RECONCILIATION_REQUIRED` |
| attempt `FAILED` not yet reconciled to `NO_EFFECT` | `RECONCILIATION_REQUIRED` (FAILED alone does not prove no effect) |
| attempt `CONFIRMED` (transaction hash set) | `CONFIRMED` |
| attempt `NO_EFFECT` | `NO_EFFECT` |
| backend refused the job without any attempt | `REJECTED` |

Precedence when evidence conflicts: `RECONCILIATION_REQUIRED` > `CONFIRMED` > `SUBMITTED` > `NO_EFFECT` > `HELD` > `QUEUED`. `upstreamCode` carries the producer's own code (for example `last_outcome`).

## What the Sinera owners must build and approve

| Item | Owner | Status |
| --- | --- | --- |
| Service-to-service credential and a machine scope for ATP, issued per MCP deployment | Sinera backend/security | **Not present** |
| Mapping of `{issuer, subject, clientId}` from the MCP authorization server to a Sinera account (and a decision on which authorization server issues MCP tokens) | Sinera identity | **Not present** |
| The five adapter operations with the obligations in the OpenAPI description (unowned == nonexistent, idempotent `jobs/execute`, closed schemas, no lease/calldata/signature in responses, ambiguous = `RECONCILIATION_REQUIRED`) | Sinera backend | **Not implemented** |
| Confirmation or correction of the state mapping above | Sinera product/backend | **Open** |
| Approval to call the existing claim workflow from the new route without weakening the signer's independent checks | Sinera product owner | **Not given** |
| Signer release evidence (the 2026-11-03 review was `NO-GO` at that snapshot), feature-flag state, policy-owner quorum isolation, kill switch, timeout/ambiguous-send reconciliation | Sinera signer owners | **UNVERIFIED** |
| Owner authorization for any testnet write and the testnet E2E run | Release owner | **Not given / not run** |

**Approver of record (stated by the repository owner on 2026-11-13):** the Sinera administrator, who is also the owner of this repository, reviews and approves the Application Adapter API v1 contract and the rows above. Naming the approver is not the approval: the contract remains `DESIGN_PROPOSAL` and every row keeps its status until the approver records an explicit decision for it.

Until every row is closed the integration stays `BLOCKED_INTEGRATION`, with zero signer calls.

