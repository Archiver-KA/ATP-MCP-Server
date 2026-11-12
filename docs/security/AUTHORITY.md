# OAuth, Root Delegation, and Execution Authority

## Independent authorization layers

```text
Layer A — MCP OAuth:            Is this identified client allowed to call this tool?
Layer B — Application identity: Is this subject allowed to access this tenant/account/job?
Layer C — Commercial binding:  Does an authorized Root's approved artifact bind these exact terms?
Layer D — ATP delegation:       Is the on-chain Root-created session current and action/value scoped?
Layer E — ATP state machine:    Can the exact method run at this state and chain time?
Layer F — Signer policy:        Will the isolated signer send only its reviewed method and target?
```

**All applicable layers MUST pass independently.** OAuth scopes are **not** ATP action masks; Root session masks are **not** permission to impersonate the application account; and a signed Root session does not invent an Order approval.

## MCP OAuth protected-resource checks

- Use HTTP OAuth resource-server behavior per [official authorization spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
- Validate issuer/keys, intended audience/resource URI, temporal claims, client ID, subject, explicit tool scope and key rotation; deny unknown or ambiguous claims.
- Client login through OIDC may identify a user but **does not prove** Root wallet control.
- Do not forward MCP bearer tokens to backend or use client-controlled claims to select a privileged service credential. Backend-to-backend authorization must be separately defined.
- Browser/HTTP: TLS, CSRF/Origin/Host checks as applicable, narrow CORS, content-type/size limits, auth fail closed. Never treat CORS as authorization.

## ATP session enforcement

Only Root can create its session. The inspected ATP 2.4.0 action bits are `BUY_CREATE_AND_ESCROW`, `SELL_ACCEPT_ORIGINAL`, `SELL_PROPOSE_REVISION`, `BUY_REACCEPT_TERMS` and `BUY_CONFIRM_COMPLETION`. Delegation does not grant cancellation, dispute opening, filing, arbitration votes, governance or arbitrary escrow withdrawals.

Check Root/delegate/executor binding, chain and Core, active config, action mask, exact token, nonzero scopes and field bounds, counterparty/object, nonce/epoch/revocation, value/base units, period/lifetime limits and expiry at a suitable finalized chain snapshot. Do **not** interpret zero values generically: per-Atom zero differs from disabled period/lifetime caps. On-chain enforcement remains final at execution time.

**Completion caveat:** delegated buyer completion requires `ROOT_OR_DELEGATE`, not `ROOT_ONLY`. It can release escrow even when `spendValue=0`; spend caps alone do not bound this release. No completion MCP tool is approved in the current proposal.

## Exact commercial agreement

Require an owning application's independently authorized, immutable job/terms snapshot. Do not accept free-form payee, gross, token, asset or settlement details directly from MCP. Root binding has to survive identity selection changes; an old Root approval cannot be silently redirected. Verify payer versus Buyer Root and `refundBeneficiary` separately.

## Release / revocation

An MCP token revocation blocks future MCP calls; on-chain session revocation/epoch invalidation blocks future delegated actions; neither rewrites an already-finalized Atom. Kill switch and signer-policy controls are separate emergency defenses and must be independently testable. Any missing layer returns `BLOCKED` and **zero chain effect**.