# Adapters

Bounded connections to the outside world. `IMPLEMENTED_TESTED` locally against fakes; **no live chain read and no real application backend has ever been used.**

| Directory | Role |
| --- | --- |
| [`chain/`](chain/) | Read-only ATP 2.4.0 reader for the pinned deployment: finalized block pinned by hash, chain id and runtime-code verification, strict ABI decoding, four JSON-RPC read methods only. [`deployment.ts`](chain/deployment.ts) holds the pin and its sha256 provenance; [`abi.ts`](chain/abi.ts) the hand-reviewed ABI fragments. |
| [`app/`](app/) | Client of the proposed Application Adapter API v1 ([contract.ts](app/contract.ts), [http.ts](app/http.ts)): fixed paths on the configured origin, no redirects, no retries, closed schemas, error table; [blocked.ts](app/blocked.ts) answers `BLOCKED_INTEGRATION` for an application with no configured backend. |

Sinera's internal signer accepts `POST /attempts {jobId, leaseToken}` **only from its backend**, never from MCP. No application implements the adapter API: Sinera has no service route or machine scope, and Dashboard has no job ledger, signer or service API, so its integration is `BLOCKED`. No shared application credentials, untrusted RPC URLs or token passthrough; chain, Core, config, ABI, runtime hash and finality are pinned in the read adapter. Tests: [`tests/integration/`](../../tests/integration/README.md), [`tests/security/egress-backend.test.ts`](../../tests/security/egress-backend.test.ts).
