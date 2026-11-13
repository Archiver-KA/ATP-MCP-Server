# Authorization

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment. Status: `IMPLEMENTED_TESTED` locally for layer A; layers B-F are owned by others and are not implemented or verified here.

Reading order: [Getting started](getting-started.md) → [Tool reference](tool-reference.md) → this page → [Configuration](configuration.md).

## The layered model

An MCP access token answers one question only. Every layer must pass on its own; none substitutes for another.

| Layer | Question | Owner | In this repository |
| --- | --- | --- | --- |
| A - MCP OAuth | Is this identified client allowed to call this tool? | This server | Implemented, tested locally ([`src/auth/`](../../src/auth/), [`src/policy/`](../../src/policy/)) |
| B - Application identity | Is this subject allowed to access this account / tenant / job? | Owning application backend | Not implemented; MCP forwards `{issuer, subject, clientId}` only |
| C - Commercial binding | Does an authorized Root's approved artifact bind these exact terms? | Owning application ledger | Not implemented |
| D - ATP delegation | Is the on-chain Root-created session current and action/value scoped? | `DelegationManager` | Read-only reporting via `atp_get_delegation_session` |
| E - ATP state machine | Can the exact method run at this state and chain time? | `AtomCore` | Read-only |
| F - Signer policy | Will the isolated signer send only its reviewed method and target? | Signer (Sinera Worker) | Not touched by MCP |

OAuth scopes are **not** ATP action bits. A scope never grants a cancel, dispute, filing, governance or arbitration right (no delegated action exists for those). A Root session does not grant OAuth access, and neither invents an order approval.

## Scopes

| Scope | Allows | Plus |
| --- | --- | --- |
| `atp:read` | `atp_get_atom`, `atp_get_delegation_session`, `atp_get_execution_attempt`, `atp_get_execution_result` | |
| `atp:preflight` | `atp_simulate_authorized_action` | operator gate `ATP_MCP_PREFLIGHT_ENABLED_APPS` |
| `atp:execute` | `atp_request_authorized_execution` | operator gate `ATP_MCP_EXECUTION_ENABLED_APPS` |

Matching is exact string membership. No scope implies another (`atp:execute` does not include `atp:read`), and there are no prefix or wildcard rules ([`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts)).

## Token requirements

The server validates every request's bearer token itself ([`src/auth/jwt-verifier.ts`](../../src/auth/jwt-verifier.ts)). It does not call an introspection endpoint.

| Requirement | Detail |
| --- | --- |
| Format | RFC 9068 JWT access token, compact JWS, at most 12000 characters. `typ` header absent, `at+jwt`, `application/at+jwt` or `jwt`; ID tokens are refused. |
| Signature | Asymmetric JWS only: `ES256`, `ES384`, `ES512`, `RS256`, `RS384`, `RS512`, `PS256`, `PS384`, `PS512`, `EdDSA`, `Ed25519`, restricted to `ATP_MCP_AUTH_ALGORITHMS` (default `ES256,RS256,EdDSA`). `none` and HS* are refused. Keys come only from `ATP_MCP_AUTH_JWKS_URL`; `jku`/`x5u` headers are ignored. |
| Issuer | `iss` equals `ATP_MCP_AUTH_ISSUER` exactly (a trailing-slash difference fails). |
| Audience | `aud` contains the resource URL (`ATP_MCP_RESOURCE_URL`, canonical form without trailing slash; the single-trailing-slash spelling is also accepted). The token must have been requested with the resource indicator (RFC 8707). Other audiences, prefixes and missing `aud` fail. |
| Time | `exp` and `sub` required; clock tolerance 30 s; `nbf` and `iat` checked; `exp` at most 24 hours ahead. |
| Subject | `sub`, visible ASCII without spaces, 1-255 characters (`TOKEN_SUBJECT_INVALID` otherwise). This is the same grammar (`CALLER_IDENTITY_PATTERN`, [`src/core/references.ts`](../../src/core/references.ts)) the backend adapter requires for the forwarded caller assertion, so a verified caller can always reach a backend tool. |
| Client | `client_id` (or `azp`); if both are present they must be equal; same grammar as the subject (`TOKEN_CLIENT_MALFORMED` otherwise). The id must be a key of `ATP_MCP_CLIENTS`. |
| Scopes | `scope` (space-delimited string) **or** `scp` (array), not both; at most 64 entries. At least one of `atp:read`, `atp:preflight`, `atp:execute` must be present to use the resource at all. |

Not accepted: a token in the URL query (`access_token`, `token`, `bearer`), a second `Authorization` header, any scheme other than `Bearer`.

## Client registry: how a client gets an application

`ATP_MCP_CLIENTS` is a JSON object mapping a verified client id to `{ "application": "sinera" | "dashboard" }`. The application - and with it the backend and gates used - comes **only** from this registry. No token claim, header or tool argument can change it. A valid token from an unregistered client is authentic but not authorized here (HTTP 403). An absent or empty registry denies every token.

## What an authorization-server operator must configure

| Item | Requirement |
| --- | --- |
| Resource | Register this server's resource URL as an audience / resource indicator, with the three scopes. |
| Issuer and keys | Publish a stable `iss` and an https JWKS with asymmetric keys; rotate with new `kid`s (the server refetches on an unknown `kid`, with a 30 s cooldown and 10 min cache). |
| Client | Register each MCP client; the resulting `client_id` is what the MCP operator puts in `ATP_MCP_CLIENTS`. Public clients should use authorization code with PKCE; the server does not check the grant type. |
| Claims | Put `sub`, `client_id` (or `azp`), `scope` or `scp`, `exp`, `iat`, `aud`, `iss` in the access token. Keep lifetimes short (the server rejects more than 24 hours). |
| Discovery | The server advertises `authorization_servers: [<issuer>]` in its protected-resource metadata and does not host authorization-server metadata. Make the issuer's own discovery document available. |
| Revocation | Tokens remain valid at this server until `exp`; revocation at the authorization server is not consulted. Short lifetimes and removal from `ATP_MCP_CLIENTS` are the MCP-side controls. |

## 401 and 403 behaviours

All rejections are JSON-RPC-shaped bodies `{ jsonrpc: "2.0", id: null, error: { code: -32000, message: <reasonCode>, data: { correlationId } } }`. Reason codes are stable; no token content or claim value is ever echoed. `WWW-Authenticate` always carries `resource_metadata` pointing at the metadata document.

| Situation | Status | `WWW-Authenticate` | Reason codes |
| --- | --- | --- | --- |
| No credentials | 401 | `Bearer resource_metadata="..."` (no `error`) | `TOKEN_MISSING` |
| Bad header or token in the query | 401 | `error="invalid_token"` | `TOKEN_IN_QUERY`, `AUTHORIZATION_HEADER_MULTIPLE`, `AUTHORIZATION_HEADER_MALFORMED`, `AUTHORIZATION_SCHEME_UNSUPPORTED` |
| Invalid token | 401 | `error="invalid_token"` | `TOKEN_MALFORMED`, `TOKEN_EXPIRED`, `TOKEN_NOT_YET_VALID`, `TOKEN_ISSUER_INVALID`, `TOKEN_AUDIENCE_INVALID`, `TOKEN_SIGNATURE_INVALID`, `TOKEN_ALGORITHM_REJECTED`, `TOKEN_KEY_UNKNOWN`, `TOKEN_TYPE_INVALID`, `TOKEN_SUBJECT_INVALID`, `TOKEN_CLIENT_MISSING` / `_MALFORMED` / `_AMBIGUOUS`, `TOKEN_SCOPE_AMBIGUOUS` / `_MALFORMED`, `TOKEN_LIFETIME_EXCESSIVE`, `TOKEN_EXPIRY_INVALID`, `TOKEN_ISSUED_AT_INVALID` |
| Authentic token, client not registered | 403 | `Bearer resource_metadata="..."` (no `error` code) | `CLIENT_NOT_REGISTERED` |
| Token carries none of the three scopes | 403 | `error="insufficient_scope", scope="atp:read"` | `SCOPE_INSUFFICIENT` |
| Key set unreachable or invalid | 503 + `Retry-After: 5` | none (so clients keep a possibly valid token) | `AUTH_UNAVAILABLE` |
| Transport rate limit | 429 + `Retry-After: 60` | | `RATE_LIMITED` |

Per-tool denials (wrong scope for a particular tool, gate off, no backend) are **not** HTTP errors; they are tool results with `isError: true`: `FORBIDDEN / INSUFFICIENT_SCOPE`, `BLOCKED_POLICY / PREFLIGHT_DISABLED` or `EXECUTION_DISABLED`, `BLOCKED_INTEGRATION`. A client that needs more scope should re-authorize with the additional scope; that is the client's and authorization server's flow, not something this server negotiates.

## Evidence

Every row above is exercised by committed tests, locally: [`tests/security/auth-denial.test.ts`](../../tests/security/auth-denial.test.ts), [`tests/security/policy-table.test.ts`](../../tests/security/policy-table.test.ts), [`tests/security/policy-matrix.test.ts`](../../tests/security/policy-matrix.test.ts), [`tests/contracts/http-surface.test.ts`](../../tests/contracts/http-surface.test.ts). Exceptions: `TOKEN_KEY_UNKNOWN` and `TOKEN_SCOPE_MALFORMED` have no dedicated test. Tokens in tests are minted with a locally generated ES256 key and an injected key set; interaction with a real authorization server is `UNVERIFIED`. Details: [docs/security/AUTHORITY.md](../security/AUTHORITY.md).
