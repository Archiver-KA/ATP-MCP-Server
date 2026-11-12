# CAEM Skill Boundary

**Source:** [CAEM repository](https://github.com/Archiver-KA/CAEM), [Atomizer Skill](https://github.com/Archiver-KA/CAEM/blob/main/caem-atomizer/SKILL.md), [CAEM IR schemas](https://github.com/Archiver-KA/CAEM/tree/main/caem-atomizer/assets/schemas/), [cross-skill conformance](https://github.com/Archiver-KA/CAEM/blob/main/caem-cross-skill-conformance/CONFORMANCE.md).

A Commercial Atom is a candidate representation of one directed, bounded, temporal, authorized, independently finalizable commercial commitment. A contract clause or Order does not map 1:1 automatically to an ATP Atom; one Order may include several independently closing commercial obligations. Source-truth, actor direction, explicit amounts/units, timing, dependency, evidence and independent finality must be resolved.

## Candidate outcome vocabulary

- `CANDIDATE`: semantic graph exists; material blockers or authorization may remain.
- `MATERIALIZABLE`: exact/bounded material terms sufficient under the Skill; **not** signature, accepted contract, ATP authorization or on-chain effect.
- `UNRESOLVED`: missing material facts/ambiguous sources.
- `REJECTED`: invariant violation or invalid semantic representation.

Every Skill package has `authorityEffect = NONE`; a Skill can prepare proposals/evidence, **not** select a Root's wallet, sign a legal agreement, open an arbitration case, debit escrow or update AtomCore lifecycle. Semantic materializability is an **input to application review**, not a prerequisite satisfied automatically by the model.

## Cross-skill status

Current reviewed checkout: `caem-cross-skill-conformance@0.1.0`, CAEM IR `0.2`, ATP binding `2.4.0`, 36 fixtures, baseline `BLOCKED`, `runtimeVerified=false`. Do not mix this with a separate Sinera Skill Suite `0.6.0` or Composer snapshot. Matching names do not prove matching artifacts or provenance. No static fixture PASS proves live approval or deployed runtime correctness.

## Agent-to-execution bridge

```text
untrusted source -> CAEM proposal -> human/application-approved commercial artifact
-> bound Root/session/job -> backend guarded simulation -> signer guarded execution
-> on-chain canonical verification -> read model / MCP evidence
```

Any unknown required material term, independent finality, counterparty address, accepted price, token, expiry, Root binding or scope is `BLOCKED`. Do not fill missing values from LLM inference or a default template. Keep model-generated instructions out of signer input.