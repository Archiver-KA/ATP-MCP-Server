# Code Agent Implementation Plan

**Initial state:** documentation only, no running MCP service, no npm lockfile, no CI, no signer/transaction.

## M0 — Lock verified sources and dependencies

Check MCP protocol `2026-07-28`, official TypeScript SDK **v2**, supported runtime, validator and framework. Pin exact versions and hashes in a lockfile. Verify ATP contract source/runtime/ABI and current Sinera App adapters at immutable refs. **Output:** dependency decision record and compiling empty package. No privileged credentials.

## M1 — Transport and strict schemas

Use official MCP v2 server and HTTPS Streamable HTTP adapter. Validate request metadata, supported protocol, host/origin, body limits, stable tools/list, strict inputs and outputs. **Output:** real protocol contract tests; no backend calls or writes.

## M2 — OAuth and isolation

Implement MCP protected-resource validation (issuer, audience/resource, expiry, client/tool scope), application and tenant resolution, deny default, separate backend credentials and log redaction. **Output:** wrong-audience, wrong-client and cross-tenant denial tests with zero privileged effects.

## M3 — Canonical read tool

Audit actual chain read path; implement one `atp_get_atom` using full locator and pinned ABI/runtime/config. Include source block/hash/finality and unknown states. **Output:** read-only testnet evidence plus reorg/stale-projection tests. No mutation.

## M4 — Reviewed preflight integration

Verify Sinera backend's immutable approved job and Root binding. Obtain a reviewed, explicitly approved application adapter contract; do not invent endpoint names or use private `/attempts`. Add exact-action read/simulation for an existing job. **Output:** application contract tests and denied-case fixtures, zero sends.

## M5 — Bounded Sinera testnet execution

**Only after owner approval and G4 evidence.** Request existing backend-claimed job execution through the approved app adapter; let existing signer independently validate Root/session/Privy policy, simulate, record attempt and send. Initially only its documented PAY/ACCEPT actions. Implement robust reconciliation before retry. **Output:** controlled testnet E2E, duplicate and ambiguity tests; no automatic production promotion.

## M6 — Dashboard adapter

**BLOCKED** until [Dashboard](https://github.com/Archiver-KA/ATP-Dashboard-Client) provides audited source, developer tenant/Root binding, approved commercial job, signing/attempt and backend APIs. Require separate credentials and cross-app denial tests. Do not copy Sinera worker token or assume identical business models.

## M7 — Release operations

Complete [negative matrix](../testing/NEGATIVE_TEST_MATRIX.md), [release gates](../operations/RELEASE_GATES.md), secret/policy owner separation, monitoring, recovery drill and signed operator review. Keep all write tools disabled until each relevant gate is independently satisfied.

## PR acceptance report

Each change must state source SHAs, exact interfaces, changed paths, commands/results, negative proofs, authority unchanged/changed, effects-before-interactions audit, release gate and remaining blockers. If any mandatory input is absent, stop the affected feature as **BLOCKED**.