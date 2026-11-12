# Incident Runbook — Draft for Operator Review

**Not executable.** Contact list, commands, logging backends and rotation procedures require owner-provided environment details before any release.

For suspected token compromise, unauthorized cross-tenant access, signer-policy change, ambiguous send, reorg, or wrong deployment: deny new MCP **write requests** via operator-controlled policy, then independently follow existing application/signer kill-switch procedures. Do not assume this cancels in-flight transactions.

Capture redacted timestamp, correlation ID, app and tenant, jobRef, signer attempt reference, contract locator, receipt/block evidence and exact observed state. Never log keys, OAuth tokens, internal caller tokens, leases or signed payloads.

Reconcile every `SUBMITTED` or `AMBIGUOUS` attempt against pinned canonical finalized chain evidence **before retry**. Rotate credentials only through their actual owners. Root delegation revocation must occur through the authorized Root path, not an invented MCP administrative tool. Do not fix lifecycle by altering Dashboard projections.

Reenable reads after verified isolation; reenable writes only with a fresh applicable release-gate review and operator sign-off.