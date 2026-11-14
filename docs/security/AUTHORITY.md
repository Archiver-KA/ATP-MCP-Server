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

### Which layer is implemented where

| Layer | Implemented in this repository? | Evidence |
| --- | --- | --- |
| A — MCP OAuth | **Yes** (`IMPLEMENTED_TESTED`, local) | `src/auth/`, `src/policy/`, `src/app.ts`; tests below |
| B — Application identity | **No.** MCP forwards only `{issuer, subject, clientId}` to the owning backend (`CallerAssertion`); the backend maps it to an account. No backend does so today. | `src/core/types.ts`, `src/adapters/app/http.ts` |
| C — Commercial binding | **No.** Owned by the application ledger. | adapter API obligations |
| D — ATP delegation | **Read-only.** MCP reports session facts from the pinned `DelegationManager` at the finalized block; it does not decide that an action is allowed. | `src/adapters/chain/reader.ts` |
| E — ATP state machine | Contract-enforced. MCP reads Atom state, never writes it. | `AtomCore` |
| F — Signer policy | **No.** The Sinera signer is not touched by MCP. | `docs/integrations/SINERA_APP.md` |

**All applicable layers MUST pass independently.** OAuth scopes are **not** ATP action masks; Root session masks are **not** permission to impersonate the application account; and a signed Root session does not invent an Order approval.

## Implemented MCP OAuth protected-resource checks

All checks run in [`src/auth/jwt-verifier.ts`](../../src/auth/jwt-verifier.ts) unless stated. Every failure is an `AtpError` with a stable reason code; no token content, claim value or library message is placed in an error or log.

| Check | Rule | Reason code on failure | Test |
| --- | --- | --- | --- |
| Header extraction | Exactly one `Authorization: Bearer <compact JWS>`; no token in the query string (`access_token`, `token`, `bearer`); duplicate headers denied | `TOKEN_MISSING`, `TOKEN_IN_QUERY`, `AUTHORIZATION_HEADER_MULTIPLE`, `AUTHORIZATION_HEADER_MALFORMED`, `AUTHORIZATION_SCHEME_UNSUPPORTED` (`src/auth/bearer.ts`) | `tests/security/auth-denial.test.ts` |
| Shape and size | Compact JWS, 3 base64url segments, at most 12000 characters | `TOKEN_MALFORMED` | same |
| Signature and keys | Keys only from the operator-configured https JWKS URL (3 s timeout, 30 s cooldown, 10 min cache); `jku`/`x5u` ignored; algorithm allow-list from `ATP_MCP_AUTH_ALGORITHMS`, asymmetric only (`none` and HS* refused, including the public-key-as-HMAC-secret confusion) | `TOKEN_SIGNATURE_INVALID`, `TOKEN_ALGORITHM_REJECTED`, `TOKEN_KEY_UNKNOWN` | same |
| Issuer | Exact string match with `ATP_MCP_AUTH_ISSUER` | `TOKEN_ISSUER_INVALID` | same |
| Audience / resource | `aud` must be the canonical resource URL (single trailing-slash spelling also accepted); anything else is another audience | `TOKEN_AUDIENCE_INVALID` | same |
| Time | `exp` and `sub` required; 30 s clock tolerance; `nbf` and `iat` checked; lifetime (`exp - now`) at most 24 h | `TOKEN_EXPIRED`, `TOKEN_NOT_YET_VALID`, `TOKEN_ISSUED_AT_INVALID`, `TOKEN_LIFETIME_EXCESSIVE` | same |
| Token type | `typ` absent, `at+jwt`, `application/at+jwt` or `jwt`; ID and logout tokens refused | `TOKEN_TYPE_INVALID` | same |
| Subject | Visible ASCII without spaces, 1-255 characters (`CALLER_IDENTITY_PATTERN`, shared with the backend adapter's caller pre-flight) | `TOKEN_SUBJECT_INVALID` | `tests/security/auth-denial.test.ts`, `tests/security/auth-identity-grammar.test.ts` |
| Client | `client_id` or `azp` required; two different values are ambiguous; same grammar as the subject | `TOKEN_CLIENT_MISSING`, `TOKEN_CLIENT_MALFORMED`, `TOKEN_CLIENT_AMBIGUOUS` | same, and `tests/security/auth-identity-grammar.test.ts` (`TOKEN_CLIENT_MALFORMED`) |
| Scopes | `scope` (space-delimited) xor `scp` (array); at most 64 entries; strict token grammar | `TOKEN_SCOPE_AMBIGUOUS`, `TOKEN_SCOPE_MALFORMED` | same |
| Client registry | The client id must be in `ATP_MCP_CLIENTS`; the **application** (`sinera` / `dashboard`) comes only from there. Authentic token from an unregistered client: HTTP 403. | `CLIENT_NOT_REGISTERED` (403) | `auth-denial.test.ts`, `tests/contracts/http-surface.test.ts` |
| Scope floor | Token must carry at least one of `atp:read`, `atp:preflight`, `atp:execute` | `SCOPE_INSUFFICIENT` (403, `insufficient_scope` challenge) | `auth-denial.test.ts` |
| Per-tool scope | Exact string membership, no wildcard or prefix; `atp:execute` implies neither `atp:read` nor `atp:preflight` and vice versa | `INSUFFICIENT_SCOPE` (tool result) | `tests/security/policy-table.test.ts`, `policy-matrix.test.ts` |
| Operator gate | PREFLIGHT / EXECUTE tools additionally need the application in the operator list; a throwing or non-boolean gate denies | `PREFLIGHT_DISABLED`, `EXECUTION_DISABLED` | `policy-table.test.ts`, `policy-matrix.test.ts` |
| Key-set outage | Not a bad token: HTTP 503 without a challenge, nothing dispatched | `AUTH_UNAVAILABLE` | `tests/contracts/http-surface.test.ts` |
| No token passthrough | The verified caller reaches the SDK as an opaque handle; the raw bearer is stripped from the forwarded request; the backend adapter sends only its own service credential | | `tests/security/auth-handoff.test.ts`, `tests/security/egress-backend.test.ts` |

Coverage notes: `TOKEN_KEY_UNKNOWN` and `TOKEN_SCOPE_MALFORMED` are implemented but have no dedicated test case; the JWKS timeout, cooldown and cache values are implemented but not asserted; JWKS fetching against a real authorization server was never exercised (tests inject a key resolver). Validation against a real issuer is `UNVERIFIED`.

The checks below remain design requirements for the layers outside this repository (B-F above):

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