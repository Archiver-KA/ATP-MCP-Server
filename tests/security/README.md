# Adversarial Security Tests

Synthetic credentials only. Denials assert **zero chain and backend calls**. See the [threat model](../../docs/security/THREAT_MODEL.md) and [negative matrix](../../docs/testing/NEGATIVE_TEST_MATRIX.md).

| File | Proves |
| --- | --- |
| [`auth-denial.test.ts`](auth-denial.test.ts) | Bearer extraction and token validation denials (audience, issuer, signature, alg none / HS256 confusion, time, client, scope, type) with challenges and audit, nothing dispatched |
| [`auth-config.test.ts`](auth-config.test.ts) | Fail-closed startup configuration; no value echoed; redacted summary |
| [`auth-handoff.test.ts`](auth-handoff.test.ts) | The verified caller reaches the SDK only as an opaque handle; forged context refused; bearer stripped |
| [`egress-backend.test.ts`](egress-backend.test.ts) | Backend client egress (constant paths, redirects, foreign origin, exact headers), no token passthrough, service credential confidentiality |
| [`policy-table.test.ts`](policy-table.test.ts) | Policy table, exact-scope matching, gates default deny, deployment-locator policy |
| [`policy-matrix.test.ts`](policy-matrix.test.ts) | Tool x scope x gate x backend x application matrix; AUTH-02, TEN-01/02, APP-01/02, OPS-01, COM-01, MCP-03 |
| [`composition-wiring.test.ts`](composition-wiring.test.ts) | Which backend each application gets in `src/main.ts`; configuration that would otherwise fail opaquely |
| [`redaction-audit.test.ts`](redaction-audit.test.ts) | Audit lines contain only allow-listed fields; redaction; sink never throws |

Not proven here (owned elsewhere): cross-tenant isolation inside a real backend, revoked-session sends, signer policy, Privy ambiguity, real reorgs, DNS/private-range rejection.
