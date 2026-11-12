# Threat Model and Negative Security Controls

**Status:** DESIGN_PROPOSAL. Sources: [OWASP MCP Security](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html), [MCP official security](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/docs/2026-07-28/tutorials/security/security_best_practices.mdx), [Sinera signer security review](https://github.com/Archiver-KA/sinera-app/blob/main/docs/backend/security/AGENT_SESSION_SIGNER_REVIEW_20261103.md).

## Assets and principals

Assets: Root funds, signed Root approvals, Agent wallet and its session, application-owned Order/job/tenant records, ATP deployed runtime identity, signer credentials, Privy policy-owner quorum, encrypted secrets, audit/receipt evidence. Principals: MCP OAuth caller, application account, verified Root wallet, session delegate, backend service and signer service are **distinct identities**. A developer account in Dashboard is not a Sinera account or ATP Root by name similarity.

## Adversaries and required defenses

| Threat | Example | Required control | Negative proof |
| --- | --- | --- | --- |
| Prompt injection and tool poisoning | Malicious Order text says to call execution for a different Root | Untrusted data never becomes policy; fixed tool catalog; strict server decisions | Poisoned metadata cannot trigger execution or change tool schema |
| Confused deputy | One OAuth token asks signer to act for an unrelated tenant | Resolve backend identity and Root/job binding independently; deny unowned records | Caller A cannot access or sign caller B's job |
| Token passthrough | MCP bearer forwarded to application API | MCP audience-bound token, separate downstream credentials and backend verification | Token with wrong `aud` fails, backend does not accept leaked MCP token |
| Scope escalation | App caller includes `rootAddress` or a fake `action` | Server picks application/tenant and job action from verified records; Root session on-chain | Mismatch rejected without an attempt |
| Session revocation race | Session revoked after cached approval | Current finalized session check with no uncontrolled cache, exact action preflight, chain guard | Revoked session cannot send a new authorized job |
| Cross-app credential reuse | Dashboard uses Sinera signer caller token | Dedicated app adapter identities; no shared job leases/secrets | Dashboard cannot call internal `/attempts` |
| Replay / double-pay | Duplicate `requestId`, concurrent workers, RPC timeout | App-owned unique job claims/attempt ledger, atomic idempotency, reconcile first | Only one business effect across concurrent duplicates |
| Ambiguous send | Privy returns no tx hash but operation may land | State `AMBIGUOUS` / reconcile, no blind resubmit | No second broadcast during unknown outcome |
| Chain reorg / stale index | UI calls Atom finalized at an unfinalized block | Verify block hash/finality and canonical Core status | Reorg invalidates earlier unfinalized claim |
| SSRF / data exfiltration | Tool input or metadata supplies internal URL | No arbitrary HTTP tool; outbound fixed service hosts, DNS/redirect controls | RFC1918, metadata IP and redirect attempts rejected |
| Signer/policy compromise | Privy signer can change its own policy | Isolated signing and policy-owner quorums, reviewed policy hash, kill switch | Signer cannot modify the signed policy |
| Overspend / wrong token | Decimal confusion or base-unit conversion | Integer base units, exact pinned token contract, session caps, fee and ratio checks | `cap+1`, wrong token and wrong counterparty refuse |
| Unbounded resource usage | Repeated long-lived calls exhaust signer credits | Payload bounds, per-identity limits, execution budget, quotas and alerts | Flood denied; no signer attempt |
| Untrusted ABI/deployment | Same contract name on different Core | Pin chain, Core, config, ABI + runtime hashes and verify readback | Wrong runtime/code hash fails closed |
| Sensitive log or output | Headers, wallet signatures, OAuth token in trace | Allowlisted audit fields and error codes; redacted logs | Logs/outputs do not contain secrets |

## Test fixtures

Prepare deterministic mock contracts for denial cases; do not simulate success by skipping authorization. Security tests must verify **zero signer invocations, zero chain writes and zero unauthorized ledger effects** on blocked inputs. Use sandboxed test-only keys/fixtures; never live customer addresses or secret values.

## Residual risks and sign-off

ATP's recorded test deployment reports `controller separation = NOT_ACHIEVED`; do not claim independent arbitration controller security. Existing Sinera signer documents acknowledge policy limitations and unresolved ambiguous Privy bundles. These are **not fixed by MCP**. Production requires explicit review of controller independence, signer policy isolation, privileged endpoint exposure, on-chain release and incident response with operator approval.

A Model's apparent understanding, static conformance `PASS`, API 200 response or `eth_call` simulation does not substitute for end-to-end authorization and confirmed on-chain evidence.