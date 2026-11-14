# Core

Shared contracts with no I/O. `IMPLEMENTED_TESTED` locally.

| File | Content |
| --- | --- |
| [`types.ts`](types.ts) | `Application`, OAuth `SCOPES`, `AuthenticatedCaller`, `CallerAssertion`, ATP enums in ABI-ordinal order (ATP specification section 3), session action bit values (section 11), `ChainEvidence`, `AtomFacts`, `SessionFacts`, `JobObservation`, `PreflightObservation`, `SessionBinding` |
| [`ports.ts`](ports.ts) | `ChainReader`, `ApplicationBackend`, `FeatureGates`, `RateLimiter`, `AuditSink`, `DeploymentPin`; documents what every implementation MUST do |
| [`errors.ts`](errors.ts) | `AtpError` (the only error type allowed across layers), the 12 `ErrorCategory` values, reason-code grammar |
| [`references.ts`](references.ts) | The single identifier grammar (job and session references, request id, correlation id, hex patterns) shared by tool schemas, the backend adapter, the audit sink and the OpenAPI document |
| [`rate-limit.ts`](rate-limit.ts) | The one rate-limit charge model and the caller bucket key |

Nothing here grants a permission; every value is an observation or an identifier. Contract overview: [docs/architecture/CONTRACTS.md](../../docs/architecture/CONTRACTS.md).
