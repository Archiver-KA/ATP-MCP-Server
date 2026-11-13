# Telemetry

JSON-lines audit sink and free-text redaction. `IMPLEMENTED_TESTED` locally ([`tests/security/redaction-audit.test.ts`](../../tests/security/redaction-audit.test.ts)).

| File | Role |
| --- | --- |
| [`audit-sink.ts`](audit-sink.ts) | One line per `AuditEvent` with allow-listed fields only; identifier fields must match their grammar or are dropped; the subject is replaced by a salted SHA-256 prefix; `emit()` never throws |
| [`redact.ts`](redact.ts) | Removes URL credentials/query, bearer and credential pairs, JWT-like strings, long hex, UUIDs and opaque tokens from diagnostic text; bounded work |

Fields and the redaction rules: [docs/guides/operations.md](../../docs/guides/operations.md). Never logged: prompts, credentials, Privy authorization signatures, signer leases, private keys, raw signed payloads, bearer tokens. Audit is observation, not authority. No exporter, retention policy or tracing backend is chosen; stdout is the only sink.
