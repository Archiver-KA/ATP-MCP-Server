# ATP 2.4.0 — Runtime and Action Guard Summary

**Upstream source:** [CAEM shared ATP 2.4 runtime binding](https://github.com/Archiver-KA/CAEM/blob/main/caem-commercial-shared/runtime/ATP_2_4_RUNTIME_BINDING.md) (inspected blob `98679f36bc8bffa33ab31d8add471477c5a5b6ed`). This is a **summary**, not a substitute for exact ATP code/ABI/runtime manifest.

## Deployment identity

Recorded inspection: `2.4.0` contract/EIP-712 version on BSC Testnet `chainId=97`. The October 2026 source reports historical `VERIFIED_RECORDED_DEPLOYMENT` and `controller separation: NOT_ACHIEVED`. Runtime must re-verify exact `chainId`, `AtomCore`, module addresses, current config, ABI/runtime hashes, selected block, block hash, finality and pause. Do not hardcode an unreviewed address or infer current state from the historical report.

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

Never invent function selectors, structure layouts, action masks, error codes, fee math, allowance steps or deployment addresses. Derive exactly from pinned ABI/source and test on an authorized, isolated environment. Static synthetic `eth_call` tests are not payment, escrow or settlement verification.