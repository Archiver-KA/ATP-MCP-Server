# Incident Runbook — Draft for Operator Review

**Draft; not executable.** Contact list, logging backend and rotation procedures require owner-provided environment details before any release. The levers below are the ones the code actually has; no incident drill has been run.

## Operator levers that exist in this repository

| Lever | Effect | How | Notes |
| --- | --- | --- | --- |
| Execution gate | `atp_request_authorized_execution` denied (`BLOCKED_POLICY / EXECUTION_DISABLED`) for the application | Remove the application from `ATP_MCP_EXECUTION_ENABLED_APPS`, restart | Gates are static; there is no runtime toggle. Does not cancel an in-flight backend call or transaction. |
| Preflight gate | `atp_simulate_authorized_action` denied (`PREFLIGHT_DISABLED`) | Remove from `ATP_MCP_PREFLIGHT_ENABLED_APPS`, restart | same |
| Client registry removal | Every token of that client gets 403 `CLIENT_NOT_REGISTERED` | Edit `ATP_MCP_CLIENTS`, restart | Quickest way to cut one client off from all tools, reads included. Empty registry denies everyone. |
| Backend credential | Backend calls fail (`BACKEND_SERVICE_AUTH_FAILED`) once the owner revokes it | Rotate/revoke at the backend; update `ATP_MCP_*_BACKEND_TOKEN`, restart | The backend owner controls its side. |
| Unset backend | Tools for that application answer `BLOCKED_INTEGRATION` | Unset `ATP_MCP_*_BACKEND_URL` and `_TOKEN` (and remove the app from the gate lists, otherwise startup fails), restart | |
| Stop the service | All tools unavailable | Stop the process/container | SIGTERM drains in-flight requests, forced exit after 15 s. |
| Token compromise | Tokens remain valid until `exp` (at most 24 h accepted) | Revoke at the authorization server; remove the client from `ATP_MCP_CLIENTS` as the immediate MCP-side measure | MCP does not call a revocation or introspection endpoint. |

The rate limiter is per process and resets on restart. After any of the above, check the audit lines for the correlation ids involved.

## Narrative

For suspected token compromise, unauthorized cross-tenant access, signer-policy change, ambiguous send, reorg, or wrong deployment: deny new MCP **write requests** via operator-controlled policy, then independently follow existing application/signer kill-switch procedures. Do not assume this cancels in-flight transactions.

Capture redacted timestamp, correlation ID, app and tenant, jobRef, signer attempt reference, contract locator, receipt/block evidence and exact observed state. Never log keys, OAuth tokens, internal caller tokens, leases or signed payloads.

Reconcile every `SUBMITTED` or `AMBIGUOUS` attempt against pinned canonical finalized chain evidence **before retry**. Rotate credentials only through their actual owners. Root delegation revocation must occur through the authorized Root path, not an invented MCP administrative tool. Do not fix lifecycle by altering Dashboard projections.

Reenable reads after verified isolation; reenable writes only with a fresh applicable release-gate review and operator sign-off.