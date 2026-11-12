# Negative and Integration Test Matrix

**All tests below are specifications, not PASS results.** Blocked requests must produce **zero unauthorized job, signer and on-chain effects**.

| ID | Fault / attack | Required result |
| --- | --- | --- |
| MCP-01 | Unsupported pre-2026 handshake/version or missing per-request metadata | Protocol error; zero tool calls |
| MCP-02 | Oversized body, incorrect content type or Origin/Host | Reject before dispatch |
| MCP-03 | Unknown tool, additional schema fields or invalid Atom locator | Strict error, no adapter call |
| MCP-04 | Poisoned tool description or data text | Fixed tool registry unaffected |
| AUTH-01 | Missing, expired, forged issuer or wrong-audience token | Reject; never pass token downstream |
| AUTH-02 | Read-scoped token calling execute | Reject before application access |
| TEN-01 | Cross-tenant job lookup or wrong application client | No details leaked or signer invoked |
| TEN-02 | Forged Root/account fields; same Root in another application | No inference of ownership |
| POL-01 | Revoked/expired session or changed epoch | No new send |
| POL-02 | Missing action bit; delegate/executor mismatch | No new send |
| POL-03 | Wrong chain/Core/token/counterparty/config or hash | No new send |
| POL-04 | Caps exceeded; zero value misinterpreted as unlimited | No new send |
| POL-05 | Strict deadline boundary; wrong Atom state | No new send |
| POL-06 | Delegated completion against `ROOT_ONLY` | No escrow release |
| COM-01 | CAEM MATERIALIZABLE without Root-approved terms | No execution |
| COM-02 | Changed payee Root or amount after approved artifact | No execution |
| APP-01 | Dashboard missing integration contract | BLOCKED_INTEGRATION |
| APP-02 | MCP attempts direct signer `/attempts` access | No tool/path/credential |
| JOB-01 | Two concurrent requests for same job | At most one outbound attempt |
| JOB-02 | Different MCP request IDs for same commercial effect | No duplicate Atom |
| JOB-03 | Timeout after signer receives job | Reconcile; no blind retry |
| JOB-04 | Privy ambiguous bundle, no tx hash | Preserve unknown outcome |
| JOB-05 | Unfinalized receipt reorg | Never mark FINALIZED |
| JOB-06 | Indexer stale despite confirmed Core event | Canonical read wins |
| SEC-01 | SSRF, URL redirects, metadata IP and DNS rebinding | No arbitrary egress |
| SEC-02 | Secret/token/lease/signature in error, output or log | Redact and reject leakage |
| SEC-03 | Signer policy hash or owner quorum mismatch | Signer rejects independently |
| SEC-04 | Flood, cancellation, repeated timeouts | Bounded work; no extra send |
| OPS-01 | Disabled execution feature flags | All write requests denied |

Stages: **unit** → **MCP protocol contract** → **application adapter contract** → **adversarial tests** → **authorized testnet E2E** → **soak and operational drills**. Live execution tests require explicit owner approval, controlled wallets and current deployment pins. Record exact commands, fixture IDs, transaction hashes and finality evidence; avoid real customer data or secrets.