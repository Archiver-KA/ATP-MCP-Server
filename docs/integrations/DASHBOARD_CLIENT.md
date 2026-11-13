# ATP Dashboard Client — BLOCKED: No Backend Contract to Bind To

**Repository:** [Archiver-KA/ATP-Dashboard-Client](https://github.com/Archiver-KA/ATP-Dashboard-Client). **Inspected locally 2026-11-13, HEAD `c1608a7`** (read-only checkout `/home/user/atp-dashboard-client`).

## Corrected observation

The earlier observation of 2026-11-12 ("`main` contained only `README.md`") is **outdated**. The repository is now a Next.js developer portal with 400 tracked files. What the inspection found:

| Fact | Consequence |
| --- | --- |
| The server never signs or broadcasts. | There is no Dashboard signer or execution path for MCP to request. |
| `/api/atp/*` routes are same-origin, unauthenticated and draft-preparing. | They are not a service API: no service credential, no caller identity, no scopes, and they prepare drafts rather than execute. |
| No job ledger, no signer, no service API. | Nothing equivalent to the adapter API's `jobs/attempt`, `jobs/execute` or `jobs/result` exists. |
| No MCP reference. | No client or server integration point exists. |

The integration therefore stays **`BLOCKED`**, now for a precise reason: there is **no backend contract to bind to**, not a lack of source. MCP behaviour is unchanged: `application = dashboard` is selectable only through the server-side client registry, and with no `ATP_MCP_DASHBOARD_BACKEND_URL` / `_TOKEN` every backend-dependent tool answers `BLOCKED_INTEGRATION / DASHBOARD_BACKEND_CONTRACT_NOT_CONFIGURED` with zero outbound calls (`tests/integration/backend-http.test.ts`, `tests/security/policy-matrix.test.ts` APP-01). `atp_get_atom` needs no backend and works for a Dashboard-registered client.

## Do not assume

- A developer login is the ATP `rootBuyer` or `rootSeller`.
- A public API key is a Root authorization.
- Dashboard can call the Sinera `sinera-agent-signer` Worker or share its operator credential.
- Same chain/Core means same application Order, account, idempotency or commercial agreement.
- "Similar functionality" means wire-compatible schemas, trust controls or deployed state.

## What the Dashboard owners must build and approve

| Required artefact | Why needed | Status |
| --- | --- | --- |
| An authenticated service API for the adapter operations (or an owner-approved equivalent), with a per-MCP-deployment credential | Today's routes are unauthenticated and same-origin | **Not present** |
| Developer/organization identity model and mapping from `{issuer, subject, clientId}` to an account | Resolve the caller and tenant server-side | **Not present** |
| Root wallet binding with cryptographic authorization | Prevent developer-to-Root authority inference | **Not present** |
| A job/Order/terms model with idempotent execution claims and an attempt ledger | Bind exact commercial intent; prevent duplicate sends | **Not present** |
| A signer or executor integration and secret ownership | A legitimate write path (the server currently never signs) | **Not present** |
| Deployment pin and canonical readback alignment | The Dashboard has its own deployment record (`src/lib/atp/chain/deployment-record.ts`); this server's pin was cross-checked against it offline and the addresses, config id and keccak256 runtime hashes agree | Cross-check **done**; live check UNVERIFIED |
| Integration consent, scopes and isolation tests | Prevent cross-platform privilege propagation | **Not present** |

## Future adapter contract

The proposed binding is [Application Adapter API v1](../../schemas/application-adapter-api-v1.openapi.json) ([guide](../guides/application-adapter-api.md)); it is a `DESIGN_PROPOSAL` and Dashboard has not been asked to implement it. It must not be read as a Dashboard commitment. Until a Dashboard owner implements and approves it, MCP must not return fabricated Dashboard data or permit Dashboard-initiated writes. G5 stays `BLOCKED`.
