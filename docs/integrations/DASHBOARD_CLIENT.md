# ATP Dashboard Client — BLOCKED Until Source Audit

**Repository:** [Archiver-KA/ATP-Dashboard-Client](https://github.com/Archiver-KA/ATP-Dashboard-Client).

**Observed GitHub state on 2026-11-12:** private repository `main` contained only `README.md`, with text `# ATP-Dashboard-Client`. No inspectable client source, backend API, developer account model, user scopes, wallet ownership binding, signing service, job ledger, token authorization, rate controls or release evidence.

## Do not assume

- A developer login is the ATP `rootBuyer` or `rootSeller`.
- A public API key is a Root authorization.
- Dashboard can call the Sinera `sinera-agent-signer` Worker or share its operator credential.
- Same chain/Core means same application Order, account, idempotency or commercial agreement.
- "Similar functionality" means wire-compatible schemas, trust controls or deployed state.

## Audit artifacts required

| Required artifact | Why needed | Current status |
| --- | --- | --- |
| Client/backend source and exact ref | Determine true API semantics, session/client life cycle | BLOCKED |
| Developer and organization identity model | Resolve authenticated subject and tenant | BLOCKED |
| Root Wallet binding + cryptographic authorization | Prevent developer-to-Root authority inference | BLOCKED |
| Existing job/Order/terms model and idempotency | Bind exact commercial intent and prevent duplicate sends | BLOCKED |
| Signer/executor integration and secret ownership | Establish legitimate write path | BLOCKED |
| ATP deployment pins and canonical readback | Verify correct chain/ABI/config/finality | BLOCKED |
| Integration consent, scopes and isolation tests | Prevent cross-platform privilege propagation | BLOCKED |

## Future adapter contract

Only after audit, define reviewed versions for `resolveCaller`, `readCanonicalAtom`, `readOwnedJob`, `simulateApprovedJob`, `requestAuthorizedJobExecution`, and `readExecutionResult` **if corresponding authorized implementations already exist or are separately approved**. These are conceptual responsibilities, **not predefined methods**.

For now, MCP must not return fabricated Dashboard data or permit Dashboard-initiated writes. Expose a deterministic `BLOCKED_INTEGRATION` result and link the missing evidence request.