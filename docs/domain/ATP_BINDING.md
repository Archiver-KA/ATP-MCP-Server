# ATP 2.4.0 — Runtime and Action Guard Summary

**Upstream source:** [CAEM shared ATP 2.4 runtime binding](https://github.com/Archiver-KA/CAEM/blob/main/caem-commercial-shared/runtime/ATP_2_4_RUNTIME_BINDING.md) (inspected blob `98679f36bc8bffa33ab31d8add471477c5a5b6ed`). This is a **summary**, not a substitute for exact ATP code/ABI/runtime manifest.

## Deployment identity

Recorded inspection: `2.4.0` contract/EIP-712 version on BSC Testnet `chainId=97`. The October 2026 source reports historical `VERIFIED_RECORDED_DEPLOYMENT` and `controller separation: NOT_ACHIEVED`. Runtime must re-verify exact `chainId`, `AtomCore`, module addresses, current config, ABI/runtime hashes, selected block, block hash, finality and pause. Do not hardcode an unreviewed address or infer current state from the historical report.

## Pinned deployment as implemented

The reader is pinned in [`src/adapters/chain/deployment.ts`](../../src/adapters/chain/deployment.ts) (`PINNED_DEPLOYMENT`, `PROVENANCE`). Nothing is learned from the RPC at runtime; the reader compares the chain with the pin and refuses to answer on any mismatch (`UNSUPPORTED_DEPLOYMENT`).

| Item | Value (see the file for module hashes) |
| --- | --- |
| Deployment id / protocol version / chain | `bsc-testnet-20261008` / `2.4.0` / `97` |
| Config id | `0x7abc539244cf4517dc09c0ea4bb3458eddecf79a2c37249e740da03f3d5b36bd` |
| `AtomCore` | `0x5db8ce9604c03cc43a5dc9dc20fb76583ba5a46c` |
| `DelegationManager` | `0x1624463de4727d91d027fcc16c6b3d932cbd38d5` |
| Also pinned | `IntentValidator`, `ProtocolConfigRegistry`, `ArbitrationCaseManager` (executed by Atom reads, notably `receiptData` of a disputed Atom) |
| Primary runtime pin | keccak256 of the complete deployed runtime, immutables included (from ATP Protocol Docs `active-deployment-verification-v3.json`); secondary pin SHA-256 (from the Sinera deployment record); byte length. All three must agree. |

Provenance: every value was derived offline from read-only sources recorded with exact path and sha256 in `PROVENANCE` (ATP Protocol Docs HEAD `a6b9b03`: manifest, verification-v3, forge outputs for `AtomCore` and `DelegationManager`, specification; cross-checks against the Dashboard Client and Sinera deployment records). The runtime was reconstructed from the forge `deployedBytecode` plus the immutable values/offsets and hashes to the recorded keccak256 and SHA-256 for every pinned module. The Sinera record also carries an older deployment (`bsc-testnet-20260920`) with a different config id and addresses; it is a distinct deployment and is **not supported**.

`tests/integration/chain-abi-provenance.test.ts` always asserts the committed sha256 values and, when the read-only reference checkouts are present, re-derives each value from them (the test records which mode ran). **No live chain read has been performed**: the sandbox proxy blocked every BSC testnet RPC, so the pin has never been compared with the actual chain. Status: pin and ABI fragments `VERIFIED_SOURCE` (offline); live match `UNVERIFIED`.

### How a read is verified (per call)

Finalized block (number, hash, timestamp) and `eth_chainId` first; refuse a finalized block older than 120 s (default window, configurable 5..900 s in code) or dated more than 30 s in the future (`STALE_STATE`); verify runtime code (length, keccak256, SHA-256) of every contract the read executes at that block number; make every `eth_call` at that same number, decode strictly and re-encode canonically; re-read the header by number and require the same hash. Unknown enum ordinals, unknown session action bits, an empty action mask, a foreign `configId` or protocol version, and non-canonical ABI words all fail closed. Only the exact `AtomNotFound(atomId)` / `SessionUnknown(sessionId)` custom errors for the queried id mean "not found". Source: [`src/adapters/chain/reader.ts`](../../src/adapters/chain/reader.ts); tests `tests/integration/chain-reader-*.test.ts`.

### Enum ordinals and action bits used by the code

Cited from the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs, sha256 `2fd1438d...cc1f0` in `PROVENANCE`), section 3 for enums and section 11 for action bits; the arrays in [`src/core/types.ts`](../../src/core/types.ts) are in ABI-ordinal order.

| Enum (spec section) | Ordinals in order |
| --- | --- |
| `AtomState` (3) | `PENDING_ACCEPTANCE, PENDING_REACCEPTANCE, ACTIVE, DISPUTED, FINALIZED` |
| `TerminalOutcome` (3) | `NONE, RELEASE, REFUND, SPLIT, CANCELLED, EXPIRED` |
| `CompletionMode` (3) | `ROOT_ONLY, ROOT_OR_DELEGATE, TIMEOUT_ONLY` |
| `DisputeOpeningMode` (3) | `UNSET, DISABLED, EITHER_ROOT` |
| `DelegationLifetime` (3) | `ONE_SHOT, UNTIL_TIMESTAMP, NO_EXPIRY` |
| `FinalizationRoute` (3, `IAtomCore`) | `NONE, BUYER_COMPLETION_ROOT, BUYER_COMPLETION_DELEGATE, ACTIVE_TIMEOUT, CANCELLED, EXPIRED, DISPUTE_BUYER_SELLER, DISPUTE_SINERA_BUYER, DISPUTE_SINERA_SELLER, DISPUTE_ARBITRATION_AWARD` |

| Session action (spec section 11) | Bit | Value |
| --- | --- | --- |
| `BUY_CREATE_AND_ESCROW` | `1 << 0` | 1 |
| `SELL_ACCEPT_ORIGINAL` | `1 << 1` | 2 |
| `SELL_PROPOSE_REVISION` | `1 << 2` | 4 |
| `BUY_REACCEPT_TERMS` | `1 << 3` | 8 |
| `BUY_CONFIRM_COMPLETION` | `1 << 4` | 16 |

The spec states that these are the only delegated action bits and that no delegated dispute or case action exists. `UNSET`, `NONE` and unknown encodings are fail-closed sentinels where they are not an explicit pre-state; the reader rejects an unknown ordinal instead of mapping it.

## Canonical facts

- `AtomCore` alone writes Atom lifecycle and terminal outcome; applications may project but cannot override.
- `EscrowVault` and `SettlementEngine` handle exact ERC20 custody and settlement via the authorized path. Token symbol is not token identity; never assume stablecoin token decimals.
- `AssetRegistry` quantity is registered on-chain inventory. Unregistered services/physical-goods commercial quantities do not become `Atom.quantity`. For unregistered offchain goods the binding sets on-chain quantity/asset ID zero, release disposition NONE and positive gross.
- `AtomId` is contract/chain/Root/salt bound, **not** an Order ID or plan node. Use complete locator.

## State-specific actions

| Delegation bit / method family | Guard summary | Notes |
| --- | --- | --- |
| `BUY_CREATE_AND_ESCROW` | Verified buyer Root session, delegated caller/executor and exact funded/consented intent | Session executor may create through its authorized path; not an arbitrary payer/Root substitution |
| `SELL_ACCEPT_ORIGINAL` | `PENDING_ACCEPTANCE`, `t < acceptanceDeadline`, valid seller Root or seller session | Activation and inventory reservation follow contract rules |
| `SELL_PROPOSE_REVISION` | `PENDING_ACCEPTANCE`, strict pre-acceptance deadline, valid seller session | One pending revision; does not grant new price/token/Root terms |
| `BUY_REACCEPT_TERMS` | `PENDING_REACCEPTANCE`, `t < reacceptanceDeadline`, valid buyer session | Only allowed completion mode, execution duration, challenge window change |
| `BUY_CONFIRM_COMPLETION` | `ACTIVE`, `t < challengeDeadline`, `ROOT_OR_DELEGATE` for delegated route | Can release escrow; not safe by a zero-spend assumption |

Root-only and permissionless actions have different caller rules: pending cancellation is Root-only; dispute opening is Root-only; timeouts may be permissionless, but still require a transaction; arbitration routes have exact signer/submitter requirements. **Do not add generic MCP tools for them without explicit separate authorization.**

## Time rules

```text
A = creation time + acceptanceWindow       (SELLER mode)
R = min(proposal time + reacceptanceWindow, proposalDeadline)
E = activation time + executionDuration
C = E + challengeWindow
```

`intentDeadline` is an independent strict creation cutoff. `t < deadline` is required where the protocol specifies “before”; timeout transitions use `t >= deadline`. Merely passing a deadline does **not** update stored state.

## Commercial term hashes

A `commercialPolicyHash`, `profileId` or `objectRef` can bind an assertion but does not mean ATP knows, validates or performs its offchain commercial requirements. Signatures and receipts prove narrow protocol predicates, not delivery, legal validity or an unrestricted fulfillment obligation.

## Implementation requirement

The chain reader makes only `atomStatus`, `receiptData` (AtomCore) and the DelegationManager getters `sessionTerms`, `isSessionActive`, `sessionEpoch`, `rootEpoch`, `lifetimeSpent` plus `protocolVersion`, from hand-reviewed ABI fragments ([`src/adapters/chain/abi.ts`](../../src/adapters/chain/abi.ts)); there is no write, simulation, log scan, multicall or caller-chosen target. Never invent function selectors, structure layouts, action masks, error codes, fee math, allowance steps or deployment addresses. Derive exactly from pinned ABI/source and test on an authorized, isolated environment. Static synthetic `eth_call` tests are not payment, escrow or settlement verification.