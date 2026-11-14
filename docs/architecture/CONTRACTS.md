# Internal Contracts

**Status:** the contracts below are `IMPLEMENTED_TESTED` as TypeScript source (local tests against in-memory fakes). The original design sketch is kept at the end of this page for history and is **superseded** wherever it differs from the source.

## Implemented contracts

| Contract | Source | Notes |
| --- | --- | --- |
| Shared vocabulary: `AuthenticatedCaller`, `CallerAssertion`, `ChainEvidence`, `AtomFacts`, `SessionFacts`, `JobObservation`, `PreflightObservation`, `SessionBinding`, ATP enums, session action bits | [`src/core/types.ts`](../../src/core/types.ts) | Authority-free: every value is an observation or an identifier. ATP enum order is the ABI ordinal (ATP specification section 3). |
| Ports: `ChainReader`, `ApplicationBackend`, `FeatureGates`, `RateLimiter`, `AuditSink`, `DeploymentPin` | [`src/core/ports.ts`](../../src/core/ports.ts) | Tools depend on ports only, never on a concrete adapter. |
| Error vocabulary: `AtpError`, 12 `ErrorCategory` values, reason-code grammar | [`src/core/errors.ts`](../../src/core/errors.ts) | The only error type that may cross a layer. Anything else is mapped fail-closed to `DEPENDENCY_UNAVAILABLE / UNCLASSIFIED_FAILURE`. |
| Tool inputs/outputs and error result | [`src/tools/schemas.ts`](../../src/tools/schemas.ts), published as [`schemas/tools/`](../../schemas/tools/) | Strict objects; unknown keys fail. |
| Tool policy table | [`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts) | One row per tool: risk class, exact scope, backend need, rate cost. |
| Application adapter API v1 (consumer side) | [`src/adapters/app/contract.ts`](../../src/adapters/app/contract.ts), [`schemas/application-adapter-api-v1.openapi.json`](../../schemas/application-adapter-api-v1.openapi.json) | `DESIGN_PROPOSAL`: no application implements it. Companion: [guides/application-adapter-api.md](../guides/application-adapter-api.md). |
| Configuration | [`src/config.ts`](../../src/config.ts) | Table: [guides/configuration.md](../guides/configuration.md). |

### Differences from the original sketch

| Sketch | Implemented |
| --- | --- |
| `AuthenticatedCaller.tenantKey`, `grantedToolScopes` | Not present. The caller carries `issuer`, `subject`, `clientId`, `application` (from the server-side client registry), `scopes`, `expiresAt`. Tenant and account resolution is **the owning backend's** job; MCP never holds a tenant key. |
| `CanonicalReadEvidence` with `finality: FINALIZED \| UNFINALIZED \| UNKNOWN` | `ChainEvidence` always has `finality: "FINALIZED"` and `runtimeVerified: true`; a read that cannot establish them fails instead of returning a weaker value. |
| `ExecutionObservation` kinds `BLOCKED`, `FINALIZED` | `JobObservation.kind` is one of `QUEUED, HELD, SUBMITTED, RECONCILIATION_REQUIRED, CONFIRMED, NO_EFFECT, REJECTED`. `CONFIRMED` is a ledger claim; canonical proof is `chainReadback.status = ATOM_OBSERVED` from `atp_get_execution_result`. Blocking is an `ERROR` result with a category, not an observation kind. |
| `ExecutionRequest { jobRef, requestId }` | Unchanged. |

## Adapter responsibilities (unchanged intent)

```text
resolve authenticated subject -> verified tenant/account          (owning backend)
resolve requested jobRef -> owner, Root, consent/binding, terms   (owning backend)
verify deployment + session + action scope -> current preflight   (backend + signer)
claim/reconcile atomically -> owning application ledger           (owning backend)
request bounded execution -> existing service internal contract   (owning backend)
report readback -> normalized provenance + explicit uncertainty   (backend observation + MCP chain readback)
```

The **Sinera signer is not this adapter**. No Sinera backend route implements the adapter API today, so every backend-dependent tool answers `BLOCKED_INTEGRATION` unless an operator points MCP at a backend that does. If no reviewed adapter fulfils a method, its tool returns `BLOCKED_INTEGRATION`.

## Contract tests that exist

See [docs/testing/NEGATIVE_TEST_MATRIX.md](../testing/NEGATIVE_TEST_MATRIX.md) for the row-by-row mapping. Cross-tenant denial, wrong-application denial, unknown job, ambiguous send and downstream timeout are proven against a fake backend ([`tests/security/policy-matrix.test.ts`](../../tests/security/policy-matrix.test.ts), [`tests/integration/backend-execute.test.ts`](../../tests/integration/backend-execute.test.ts)). "Duplicate request returns same state without new send" and "revoked session" are obligations of the owning backend and signer and **cannot be proven inside this repository**.

## Original design sketch (superseded; not importable)

```ts
type AuthenticatedCaller = Readonly<{
  subject: string;            // Auth server identity, never model supplied
  clientId: string;           // Verified OAuth client
  application: "sinera" | "dashboard"; // Mapped server-side
  tenantKey: string;          // Verified against backend, never user-provided
  grantedToolScopes: ReadonlySet<string>;
}>;

type AtomLocator = Readonly<{
  chainId: number;
  atomCore: `0x${string}`;
  atomId: `0x${string}`;
}>;

type CanonicalReadEvidence = Readonly<{
  locator: AtomLocator;
  blockNumber: string;
  blockHash: `0x${string}`;
  finality: "FINALIZED" | "UNFINALIZED" | "UNKNOWN";
  source: "ATOM_CORE";
}>;

// This is an opaque, non-secret reference to an approved, durable job.
// A model MUST NOT supply terms, wallet, calldata, signature or lease token.
type ExecutionRequest = Readonly<{
  jobRef: string;
  requestId: string;
}>;

type ExecutionObservation =
  | { kind: "REJECTED"; reasonCode: string }
  | { kind: "BLOCKED"; reasonCode: string }
  | { kind: "QUEUED"; jobRef: string }
  | { kind: "SUBMITTED"; jobRef: string; txHash?: string }
  | { kind: "RECONCILIATION_REQUIRED"; jobRef: string }
  | { kind: "FINALIZED"; jobRef: string; evidence: CanonicalReadEvidence };
```

These types are illustrative vocabulary only; **do not import them as production truth** before schema review. `requestId` distinguishes MCP replay requests but cannot replace the application's own identity-bound idempotency or ATP intent salt. `FINALIZED` is reportable only after exact chain/protocol evidence. Never return secrets, lease tokens or upstream bearer tokens.
