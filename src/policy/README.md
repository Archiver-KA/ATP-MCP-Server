# Policy

Front-end (layer A) authorization for the fixed tool catalog. Pure, synchronous, deny-by-default, recomputed on every call. `IMPLEMENTED_TESTED` locally ([`tests/security/policy-table.test.ts`](../../tests/security/policy-table.test.ts), [`policy-matrix.test.ts`](../../tests/security/policy-matrix.test.ts)).

| File | Role |
| --- | --- |
| [`tool-policy.ts`](tool-policy.ts) | `TOOL_POLICIES` (one row per tool: risk class, exact scope, backend need, rate cost), `authorizeToolCall` (known tool, known application, exact scope, operator gate), `hasExactScope` |
| [`deployment.ts`](deployment.ts) | `assertAtomLocatorPinned` / `assertSessionChainPinned`, evaluated before any chain or backend call |

Passing this check never grants ATP authority: the owning backend and the ATP contracts enforce tenant, Root, session and action independently. Model-supplied Root, tenant, action, wallet, price and transaction arguments do not exist in the schemas. No permission is derived from CAEM `MATERIALIZABLE` or an OAuth scope alone. Revoked sessions, wrong actions and impersonation across tenants are decided by the backend/signer/contracts (see the [negative matrix](../../docs/testing/NEGATIVE_TEST_MATRIX.md)).
