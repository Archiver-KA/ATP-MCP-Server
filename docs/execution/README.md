# Delegated Execution Lifecycle

**This is not permission to execute.** Read [PREFLIGHT.md](PREFLIGHT.md) and [JOB_AND_RECONCILIATION.md](JOB_AND_RECONCILIATION.md). Execution remains **BLOCKED** until the release owner approves an application adapter and every required test passes. The MCP side of the execute path is implemented ([`src/tools/handlers.ts`](../../src/tools/handlers.ts), [`src/adapters/app/http.ts`](../../src/adapters/app/http.ts)) and gated OFF by default (`ATP_MCP_EXECUTION_ENABLED_APPS`); it has been exercised only against fakes. No application implements the backend side, so no execution has ever been requested through it, and none has been run on a testnet.

MCP receives only non-secret job references; commercial terms originate from an approved backend record. The application ledger owns idempotency and claims. The isolated signer owns signing mechanics; ATP contracts enforce Root-created delegation and state. MCP reports only resulting observations and independently verified finality.

A tool error, network timeout or missing tx hash can represent an unknown in-flight transaction. It **never** proves a transaction did not occur.