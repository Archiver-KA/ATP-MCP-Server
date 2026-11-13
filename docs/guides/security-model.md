# Security Model

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment. Status: controls below are `IMPLEMENTED_TESTED` locally against in-memory fakes. **No independent security review has been performed.**

Reading order: [Authorization](authorization.md) → [Application adapter API](application-adapter-api.md) → this page. Full threat table with test mapping: [docs/security/THREAT_MODEL.md](../security/THREAT_MODEL.md).

## Trust boundaries

```text
[untrusted model + MCP host]
        | HTTPS, bearer token
        v
[1 ATP MCP Server]  -- read-only RPC -->  [3 chain: finalized block, pinned runtime]
        | per-application service credential, fixed paths
        v
[2 owning application backend]  -- its own private path -->  [4 signer / Privy]  -->  [5 ATP contracts]
```

| Boundary | Untrusted input | Independent check on the receiving side |
| --- | --- | --- |
| Host to MCP (1) | prompts, tool arguments, token, headers | Host/Origin/size/type guards, JWT validation, client registry, exact scope, operator gate, strict schemas |
| MCP to backend (2) | `jobRef`, `sessionRef`, `requestId` | Backend resolves caller to account, ownership, approval; MCP validates every response and cross-checks the echoed reference |
| MCP to chain (3) | RPC answers | Chain id, runtime code hash, protocol version, config id, strict ABI decoding, finalized block pinned by hash |
| Backend to signer (4) | job and lease | Signer re-reads its own job and re-validates session and policy (not touched by MCP) |
| Signer to contracts (5) | calldata | ATP contracts enforce caller, session, bounds, state and time |

## What MCP never holds or does

| It never | How this is evidenced |
| --- | --- |
| Holds a private key, wallet key, Privy credential, signer caller token or lease | No such variable in [`src/config.ts`](../../src/config.ts); no signing code in `src/`; the only credentials are the operator's per-application service tokens |
| Calls the Sinera signer `POST /attempts` or any non-contract path | The adapter builds URLs only from five constant paths on the configured origin (`tests/security/egress-backend.test.ts`) |
| Forwards the caller's bearer token | Stripped before the SDK; backend request headers are an allow-list (`tests/security/auth-handoff.test.ts`, `egress-backend.test.ts`) |
| Accepts amounts, payees, wallets, tokens, calldata, signatures, URLs or raw session ids in a tool | Strict input schemas; forbidden-name scan (`tests/contracts/tools-catalog.test.ts`, `tests/security/policy-matrix.test.ts`) |
| Lets a request choose the application or tenant | Application only from the server-side client registry |
| Writes chain state or lifecycle state | The chain client exposes four read methods only; there is no write path |
| Decides that an execution is safe to repeat | Unknown outcomes are `RECONCILIATION_REQUIRED`, never retry-safe; MCP never retries |
| Stores job or idempotency state | Stateless apart from the bounded rate-limit buckets |
| Treats a CAEM output, a `MATERIALIZABLE` flag, an order status, a wallet string or a model output as authority | No input carries them (`COM-01` test) |

## Fail-closed rules (as implemented)

- Configuration problems stop the process; an enabled gate without a backend stops the process; an empty client registry denies every token.
- Any guard failure happens before the SDK and makes zero chain and zero backend calls.
- Policy is recomputed on every call: unknown tool, unknown application, missing exact scope, closed gate, throwing or non-boolean gate, throwing limiter, failing verifier all deny.
- Backend and chain answers are validated strictly; an unknown field, an echoed reference that differs, a binding for another chain, an Atom id that differs from the request, or an evidence block from another deployment fails the call instead of being passed through or stripped.
- A chain read that cannot establish finality, freshness, chain id or runtime match fails; there is no best-effort weaker result.
- Errors carry only a category, a stable reason code, a retry flag and the correlation id; unknown throwables become `DEPENDENCY_UNAVAILABLE / UNCLASSIFIED_FAILURE`.
- Audit and redaction failures never change a decision, and the audit sink is allow-listed.
- On the execute path, every outcome that is not a provable non-send is `RECONCILIATION_REQUIRED` and never retry-safe. A provable non-send (a `PRE_SEND_REASON_CODES` failure raised before `fetch` was invoked, e.g. `EXECUTION_NOT_SENT`) keeps its own category, also never retry-safe.

## Known limitations and residual risks

| # | Limitation | Consequence and mitigation |
| --- | --- | --- |
| 1 | **Rate limiter is per process.** Buckets reset on restart, are not shared across replicas, and evict least-recently-used keys beyond 50 000. | Real quotas need the proxy or an external limiter. Not an idempotency mechanism. |
| 2 | **No live-chain evidence.** The pinned deployment, ABI fragments and runtime hashes were derived and cross-checked offline; the reader was verified only against a fake JSON-RPC. The sandbox could not reach any BSC testnet RPC. | First live read is a required release step ([release gates](../operations/RELEASE_GATES.md), G2). A pin that is wrong would fail closed (`UNSUPPORTED_DEPLOYMENT`), but this is untested against the chain. |
| 3 | **Adapter API unimplemented by any application.** Nothing exercised a real backend. | Five of six tools answer `BLOCKED_INTEGRATION` in a real deployment today. All tenant isolation claims for backends are the applications' to prove. |
| 4 | **No DNS-level egress pinning.** The code uses configured https origins and refuses redirects, but does not resolve and reject private or metadata IP ranges, nor pin DNS answers for the JWKS, RPC and backend hosts. | Enforce the egress allow-list at the network layer. A hostile DNS answer for an allow-listed host is not defended in code. |
| 5 | **SDK unknown-tool echo.** An unknown tool name yields a JSON-RPC protocol error from the SDK that includes the requested name. | A caller sees only its own string back; the server does not control this SDK behaviour. |
| 6 | **No independent security review.** All verification is the authors' own tests. | Required for G6. |
| 7 | **No conformance-suite or third-party-host evidence** (G1 partial). | Interoperability with real hosts is unproven. |
| 8 | **Token revocation is not consulted.** Tokens are valid until `exp` (at most 24 h accepted). | Short lifetimes; remove the client from the registry to cut it off. |
| 9 | **Finality lag.** Reads use the finalized block, so a just-created Atom or a just-revoked session may not be visible yet. | By design; callers treat `NOT_FOUND` as "not at that block". |
| 10 | **Single trust domain for registry and gates.** Anyone who can change the environment can open the execution gate or add a client. | Protect deployment configuration; gate changes need a restart and appear in the `startup_config` line. |
| 11 | **Upstream limits not fixed by MCP.** ATP records `controller separation = NOT_ACHIEVED`; the Sinera signer review of 2026-11-03 was `NO-GO` at that snapshot and Privy ambiguity handling is the signer's. | Production gate G6 stays `BLOCKED`. |
| 12 | **Chain reads are pinned by block number, not by block hash.** Every `eth_call` names the finalized block by number, and the block hash is re-read after the calls (`OBSERVATION_BLOCK_REPLACED` on a change), but calls are not sent with an EIP-1898 `blockHash` parameter ([`src/adapters/chain/reader.ts`](../../src/adapters/chain/reader.ts)). | A load-balanced RPC returning inconsistent views is detected only if the canonical hash at that number differs. Switching to hash-pinned calls is recommended once verified against the operator's BSC RPC provider. |
| 13 | **`chainReadback: ATOM_OBSERVED` is existence, not provenance.** It proves that the Atom the ledger named exists at the finalized block, not that this job's transaction created it. | Treat it as corroboration of the ledger's claim; linking the Atom to the job's transaction remains the owning backend's reconciliation. |
| 14 | **Token type and audience policy are permissive within the standard.** Access tokens without `typ` or with `typ: JWT` are accepted (RFC 9068 `at+jwt` is not enforced), and a multi-audience token is accepted when this resource is among its audiences. | Both are authorization-server policy decisions the operator should make (e.g. issue `at+jwt` single-audience tokens for this resource). |
| 15 | **Things not covered by any test here:** a real reorg; a real authorization server; backend idempotency; signer policy; `TOKEN_KEY_UNKNOWN` / `TOKEN_SCOPE_MALFORMED` reason codes. | See the [negative matrix](../testing/NEGATIVE_TEST_MATRIX.md). |

## What a reviewer should check first

1. [`src/tools/handlers.ts`](../../src/tools/handlers.ts), `mapExecuteFailure` and the execute handler: one call, no retry, conservative mapping.
2. [`src/adapters/app/http.ts`](../../src/adapters/app/http.ts): URL construction, headers, redirect handling, response validation, error mapping.
3. [`src/auth/jwt-verifier.ts`](../../src/auth/jwt-verifier.ts) and [`src/app.ts`](../../src/app.ts): guard order, registry lookup, scope floor.
4. [`src/adapters/chain/reader.ts`](../../src/adapters/chain/reader.ts) and [`deployment.ts`](../../src/adapters/chain/deployment.ts): finality, pinned hashes, decoding.
5. [`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts): the policy table.
6. The negative matrix rows marked `PARTIAL` or `NOT PROVABLE IN MCP`, to see who owns each remaining control.
