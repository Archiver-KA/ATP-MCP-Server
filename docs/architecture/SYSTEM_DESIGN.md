# System Design and Trust Boundaries

**Status:** layers 1-2 and the MCP side of 3 are `IMPLEMENTED_TESTED` (local, in-memory fakes). Layers 4-6 belong to the owning applications and ATP and are **not** implemented in or verified by this repository. Integration proof is pending.

```text
[Untrusted model + MCP host]
          | authenticated HTTP request
          v
[1 MCP transport / OAuth resource server]
          | validated typed principal context
          v
[2 scoped tool dispatcher / policy]
          | canonical immutable identifiers only
          v
[3 application adapter: Sinera OR Dashboard]
          | approved job resolution + durable attempt ownership
          v
[4 existing, reviewed execution service / signer]
          | signed exact method under on-chain session
          v
[5 ATP 2.4 contracts: Root session / Core / Vault]
          | transaction evidence + readback
          v
[6 canonical reconciliation -> read model -> MCP result]
```

## Implemented request pipeline

The order below is the order in code; every guard runs before the next one, and a denial at any step makes zero chain and zero backend calls. Sources: [`src/app.ts`](../../src/app.ts), [`src/transport/http.ts`](../../src/transport/http.ts), [`src/auth/`](../../src/auth/), [`src/tools/pipeline.ts`](../../src/tools/pipeline.ts), [`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts).

| # | Step | Failure answer | Where |
| --- | --- | --- | --- |
| 0 | Correlation id (UUID) generated; response always carries `X-Correlation-Id` and hardening headers | | `src/app.ts` `fetch` |
| 1 | `Host` must be exactly `host[:port]` and in `ATP_MCP_ALLOWED_HOSTS` (not applied to `/healthz`) | 403 `HOST_NOT_ALLOWED` | `hostAllowed` |
| 2 | `Origin`, if present, must equal an allow-listed origin exactly (`null` rejected); absent = non-browser client | 403 `ORIGIN_NOT_ALLOWED` | `checkOrigin` |
| 3 | Route and method: `POST` on the resource path, `GET`/`HEAD` on health and the two protected-resource metadata paths; CORS preflight only for allow-listed origins | 404 `NOT_FOUND`, 405 `METHOD_NOT_ALLOWED` | `route` |
| 4 | Content type must be JSON | 415 `CONTENT_TYPE_UNSUPPORTED` | `serveMcp` |
| 5 | Body counted byte by byte against `ATP_MCP_MAX_BODY_BYTES` (a declared `Content-Length` is only an early reject) | 400 `CONTENT_LENGTH_INVALID`, 413 `BODY_TOO_LARGE` | `readBoundedBody` |
| 6 | Bearer extraction: exactly one `Authorization: Bearer` header, no token in the query string | 401 + challenge (`TOKEN_MISSING`, `TOKEN_IN_QUERY`, `AUTHORIZATION_HEADER_*`) | `extractBearer` |
| 7 | JWT verification: signature (fixed JWKS, allow-listed asymmetric algorithms), issuer, audience = resource URL, expiry/lifetime, client id, scopes, **client registry lookup** | 401 `TOKEN_*`, 403 `CLIENT_NOT_REGISTERED`, 503 `AUTH_UNAVAILABLE` (key-set outage, no challenge) | `createJwtTokenVerifier` |
| 8 | Scope floor: the token must carry at least one of `atp:read`, `atp:preflight`, `atp:execute` | 403 `SCOPE_INSUFFICIENT` | `authenticate` |
| 9 | Transport rate limit: every authenticated MCP request is charged 1 token under a key derived from the verified `[issuer, subject, clientId]` | 429 `RATE_LIMITED` + `Retry-After` | `serveMcp`, `src/core/rate-limit.ts` |
| 10 | Verified caller handed to the SDK as an opaque handle; bearer, cookies and framing headers stripped | | `createCallerHandoff`, `forwardableRequest` |
| 11 | SDK handler (`createMcpHandler`, `legacy: 'reject'`, JSON response mode, body bound): protocol version, JSON-RPC parsing, tool lookup, input schema (issue text normalised to `INVALID_INPUT`) | 400 `-32022` unsupported protocol version; `isError` tool result for invalid input; protocol error for an unknown tool | SDK + `src/tools/server.ts` |
| 12 | Tool pipeline: re-validate arguments, tool surcharge (`rateCost - 1`, same key, skipped when 0), `authorizeToolCall` (known tool, known application, **exact scope**, operator gate for PREFLIGHT / EXECUTE), deployment-locator precheck, backend selection from the caller's application only | `isError` result: `RATE_LIMITED`, `FORBIDDEN`, `BLOCKED_POLICY`, `UNSUPPORTED_DEPLOYMENT`, `BLOCKED_INTEGRATION` | `runTool` |
| 13 | Handler: chain read and/or one backend call, each result strictly re-validated and cross-checked against the request | `isError` result with category and reason code only | `src/tools/handlers.ts` |
| 14 | Output validation against the tool's strict output schema (failure on the EXECUTE tool is `RECONCILIATION_REQUIRED`, otherwise `DEPENDENCY_UNAVAILABLE`) | as stated | `runTool` |
| 15 | Audit event (allow-listed fields) and result | | `src/telemetry/audit-sink.ts` |

Design consequences, all covered by tests listed in the [threat model](../security/THREAT_MODEL.md): the application is chosen from the verified client registry and never from tool input; the bearer token never reaches the SDK layer, a handler or a backend; a failing audit sink or limiter cannot turn a denial into an allow; any unexpected exception becomes a generic 500 with only the correlation id.

Rate limiting is charged once per request by the transport plus a tool-specific surcharge, under one key, so a `tools/call` costs exactly the tool's `rateCost` in total and any other authenticated MCP request costs 1 ([`src/core/rate-limit.ts`](../../src/core/rate-limit.ts)).

## Trust boundary contracts

| Boundary | Untrusted input | Required independent checks | Forbidden assumption |
| --- | --- | --- | --- |
| Host → MCP | Model prompt, tool params, token and client-info | Protocol schema, OAuth audience/issuer, origin, per-tool scope, rate limiting | Tool name/description or token alone conveys Root authority |
| MCP → application | `jobRef`, tenant/request metadata | Server-side application ownership and approved job identity; backend-to-backend credentials | MCP caller can select arbitrary account/Root |
| Application → signer | Claimed job/lease and private caller credentials | Signer re-reads job and on-chain scope, checked policy, exact simulation and durable attempt | Signed transaction is safe because backend says so |
| Signer → chain | Contract call, session and payment parameters | ATP contract's action-specific caller, amount, time, state and session predicates | A simulation guarantees on-chain success |
| Chain → projection | Events, state, hashes, timestamps | Finalized block provenance, deployment pin, duplicate/reorg handling | Included receipt, timestamp or cached status is canonical truth |

## Source-of-truth matrix

`AtomCore`: lifecycle/outcome; `EscrowVault` and `SettlementEngine`: funds/settlement; `AssetRegistry`: inventory; `DelegationManager`: bounded on-chain session; application backend: account/tenant, signed Root-binding, Order/approved commercial terms, job identity and attempts; CAEM: semantic candidates only; MCP: no business or protocol authority.

## Two-platform isolation

A connector chooses exactly **one** application adapter from an authenticated client configuration; a user parameter cannot switch the adapter. Even if both apps point to the same chain, credentials, Root associations, read-model IDs, job ledgers and audit identities remain separate unless an explicit migration/identity-linking contract is verified. Do not use `RootAddress` as a tenant identifier.

## Request classes

- **READ:** may return derived or canonical facts, always with provenance/finality; never signs.
- **PREFLIGHT:** independently checks an *existing* application-authorized job and simulates exact action; returns observations, not permission tokens or arbitrary transaction data.
- **EXECUTE:** never forwards calldata; requests a job-bound execution through an approved backend path; responses are submission/receipt observations until reconciliation.

## Nonfunctional requirements

Constant tool list (per current protocol), bounded JSON payloads/depth, deterministic errors, no arbitrary outbound URLs, strict body/content-type, no caching of authorization decisions across revoked sessions, correlation IDs without secrets, replay-resistant durable jobs, and a kill switch owned by execution operators. For failure logic see [JOB_AND_RECONCILIATION](../execution/JOB_AND_RECONCILIATION.md).