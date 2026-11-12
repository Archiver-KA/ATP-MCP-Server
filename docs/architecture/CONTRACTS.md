# Proposed Internal Contracts (Not Existing APIs)

**All types below are non-executable design sketches.** They do not authorize new endpoints, tables, roles, package dependencies or function signatures in Sinera or Dashboard. Refine them only against inspected application source and approved migration decisions.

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

## Adapter responsibilities

```text
resolve authenticated subject -> verified tenant/account
resolve requested jobRef -> owner, Root, consent/binding, immutable terms, action
verify deployment + session + action scope -> current preflight
claim/reconcile atomically -> owning application ledger
request bounded execution -> existing service internal contract
report readback -> normalized provenance + explicit uncertainty
```

The **Sinera signer is not this adapter**. A reviewed Sinera backend entrypoint must mediate job creation/ownership; the existing signer only accepts an internal claimed job lease. Dashboard adapter remains undefined until its code is published. If no reviewed adapter fulfills a method, its tool MUST return `BLOCKED`.

## Required contract tests

Cross-tenant denied; Root mismatch denied; wrong application adapter denied; revoked session denied; unknown job denied; duplicate request returns same state without new send; ambiguous send triggers reconciliation; downstream timeout cannot imply no effect; no raw calldata, transaction body, signature, private credential or privileged URL can traverse MCP.