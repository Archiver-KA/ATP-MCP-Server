# Integration Tests

Still in-memory: a fake JSON-RPC server, a fake backend `fetch`, and the real composition (`buildApp`) driven by the official MCP client. **No real Sinera backend, Dashboard backend, chain RPC or authorization server is involved**, and no testnet execution has been run.

| File | Proves |
| --- | --- |
| [`backend-contract.test.ts`](backend-contract.test.ts) | The OpenAPI proposal and the client implementation agree; `DESIGN_PROPOSAL` markers; Sinera mapping present |
| [`backend-http.test.ts`](backend-http.test.ts) | Blocked backend, happy paths, strict response validation, reference checks before I/O |
| [`backend-errors.test.ts`](backend-errors.test.ts) | The error table row by row for reads and execute; unowned == nonexistent |
| [`backend-execute.test.ts`](backend-execute.test.ts) | Execute ambiguity matrix: every post-send failure is `RECONCILIATION_REQUIRED`, one request, no retry |
| [`backend-runtime.test.ts`](backend-runtime.test.ts) | Token bucket and feature gates |
| [`chain-reader-atom.test.ts`](chain-reader-atom.test.ts), [`chain-reader-session.test.ts`](chain-reader-session.test.ts) | Atom and session reads, not-found semantics, strict decoding, fail-closed ordinals |
| [`chain-reader-failures.test.ts`](chain-reader-failures.test.ts) | Wrong chain/code/version, stale and replaced blocks, RPC failures, timeouts, aborts, input validation |
| [`chain-abi-provenance.test.ts`](chain-abi-provenance.test.ts) | ABI fragments and the deployment pin: committed hashes always; re-derived from the reference checkouts when present |
| [`e2e-reads.test.ts`](e2e-reads.test.ts), [`e2e-execution.test.ts`](e2e-execution.test.ts), [`e2e-rate-limit.test.ts`](e2e-rate-limit.test.ts), [`e2e-node-entry.test.ts`](e2e-node-entry.test.ts) | Discovery and read tools, bounded execution and result readback, rate-limit charging, Node entry body limits, all through the real composition |

Open for later (needs resources not available here): a live read of the pinned deployment; real-backend contract tests once an application implements the API; authorized testnet PAY/ACCEPT with duplicate, concurrent, timeout-after-send, Privy-ambiguity, delayed-indexer and reorg cases (explicit operator authorization and signer release evidence required); Dashboard integration (blocked).
