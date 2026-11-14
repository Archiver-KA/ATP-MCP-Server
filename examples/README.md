# Synthetic Examples

Snapshots of real tool calls, **generated** by [`tests/contracts/tools-examples.test.ts`](../tests/contracts/tools-examples.test.ts) against counting fakes. All identifiers are fake (repeated hex digits, `.invalid` hosts); nothing is live data. The test re-runs every scenario, requires byte equality with the committed file and validates each result against the published schemas.

| File | Scenario |
| --- | --- |
| [`benign-canonical-read.json`](benign-canonical-read.json) | Read-scoped caller reads an Atom on the (synthetic) pinned deployment: facts with finalized-block evidence |
| [`blocked-unapproved-write.json`](blocked-unapproved-write.json) | Execution requested while the operator gate is off: `BLOCKED_POLICY / EXECUTION_DISABLED`, zero backend calls |
| [`cross-tenant-denial.json`](cross-tenant-denial.json) | A job the owning application does not let the caller see: one indistinguishable `FORBIDDEN` |
| [`ambiguous-execution.json`](ambiguous-execution.json) | Backend call times out after it may have been received: `RECONCILIATION_REQUIRED`, never retry-safe |
| [`confirmed-result-with-chain-readback.json`](confirmed-result-with-chain-readback.json) | Ledger `CONFIRMED` with an Atom id and an independent `ATOM_OBSERVED` readback |

**Do not hand-edit.** Regenerate after an intentional change: `ATP_UPDATE_EXAMPLES=1 npx vitest run tests/contracts/tools-examples.test.ts`. The scenarios are defined in [`tests/helpers/tool-examples.ts`](../tests/helpers/tool-examples.ts). Never add live account data, Root signatures, bearer credentials, signer lease tokens, production calldata or anything implying a raw-transaction capability.
