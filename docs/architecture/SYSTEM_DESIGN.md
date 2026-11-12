# System Design and Trust Boundaries

**Status:** DESIGN_PROPOSAL; integration proof is pending.

```text
[Untrusted model + MCP host]
          | authenticated HTTP request
          v
[1 MCP transport / OAuth resource server]
          | validated typed principal context
          v
[2 scoped tool dispatcher / policy]
          | canonical immutable identifiers only
          v
[3 application adapter: Sinera OR Dashboard]
          | approved job resolution + durable attempt ownership
          v
[4 existing, reviewed execution service / signer]
          | signed exact method under on-chain session
          v
[5 ATP 2.4 contracts: Root session / Core / Vault]
          | transaction evidence + readback
          v
[6 canonical reconciliation -> read model -> MCP result]
```

## Trust boundary contracts

| Boundary | Untrusted input | Required independent checks | Forbidden assumption |
| --- | --- | --- | --- |
| Host → MCP | Model prompt, tool params, token and client-info | Protocol schema, OAuth audience/issuer, origin, per-tool scope, rate limiting | Tool name/description or token alone conveys Root authority |
| MCP → application | `jobRef`, tenant/request metadata | Server-side application ownership and approved job identity; backend-to-backend credentials | MCP caller can select arbitrary account/Root |
| Application → signer | Claimed job/lease and private caller credentials | Signer re-reads job and on-chain scope, checked policy, exact simulation and durable attempt | Signed transaction is safe because backend says so |
| Signer → chain | Contract call, session and payment parameters | ATP contract's action-specific caller, amount, time, state and session predicates | A simulation guarantees on-chain success |
| Chain → projection | Events, state, hashes, timestamps | Finalized block provenance, deployment pin, duplicate/reorg handling | Included receipt, timestamp or cached status is canonical truth |

## Source-of-truth matrix

`AtomCore`: lifecycle/outcome; `EscrowVault` and `SettlementEngine`: funds/settlement; `AssetRegistry`: inventory; `DelegationManager`: bounded on-chain session; application backend: account/tenant, signed Root-binding, Order/approved commercial terms, job identity and attempts; CAEM: semantic candidates only; MCP: no business or protocol authority.

## Two-platform isolation

A connector chooses exactly **one** application adapter from an authenticated client configuration; a user parameter cannot switch the adapter. Even if both apps point to the same chain, credentials, Root associations, read-model IDs, job ledgers and audit identities remain separate unless an explicit migration/identity-linking contract is verified. Do not use `RootAddress` as a tenant identifier.

## Request classes

- **READ:** may return derived or canonical facts, always with provenance/finality; never signs.
- **PREFLIGHT:** independently checks an *existing* application-authorized job and simulates exact action; returns observations, not permission tokens or arbitrary transaction data.
- **EXECUTE:** never forwards calldata; requests a job-bound execution through an approved backend path; responses are submission/receipt observations until reconciliation.

## Nonfunctional requirements

Constant tool list (per current protocol), bounded JSON payloads/depth, deterministic errors, no arbitrary outbound URLs, strict body/content-type, no caching of authorization decisions across revoked sessions, correlation IDs without secrets, replay-resistant durable jobs, and a kill switch owned by execution operators. For failure logic see [JOB_AND_RECONCILIATION](../execution/JOB_AND_RECONCILIATION.md).