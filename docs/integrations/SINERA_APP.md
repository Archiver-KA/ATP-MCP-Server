# Sinera App Adapter — Known Source, Unapproved MCP Integration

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

**No specific new Sinera API route exists by virtue of this document.** Do not invent one in this repo or enable the signer. Implement read-only adaptation first; keep write tools disabled until Sinera source and product owner explicitly approve the adapter.

## Required proof / blockers

Current deployment binding; exact application auth credential exchange (not token passthrough); function/RPC source SHA; tenant/Root/job ownership; signed commercial terms; timeout/ambiguous-send reconciliation; duplicate suppression; policy-owner quorum isolation; safe operator kill switch; negative tests. If any is missing: `BLOCKED_INTEGRATION`, zero signer calls.