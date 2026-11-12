# Release Gates

A documentation commit, green schema test or successful RPC simulation does **not** authorize payments.

| Gate | Mandatory evidence | Initial status |
| --- | --- | --- |
| G0 Documentation | Source register, architecture and Code Agent guide | DOCUMENTATION SCAFFOLD |
| G1 Protocol | Locked official TS SDK v2, MCP 2026-07-28 conformance, OAuth tests | NOT IMPLEMENTED |
| G2 Read | Deployment hash/ABI/config, canonical finality, tenant tests | NOT IMPLEMENTED |
| G3 Preflight | Reviewed backend approved-job adapter and exact on-chain session checks | BLOCKED |
| G4 Testnet write | Owner approval, known Root/session, signer self-checks, durable idempotency and E2E chain evidence | BLOCKED |
| G5 Two platforms | Dashboard source, separate identity and Root/job verification, adapter contract tests | BLOCKED |
| G6 Production | Independent security review, incident drills, controller separation, key management and explicit sign-off | BLOCKED |

Default write capability: **deny**. No automatic promotion across environments. Document chain ID, Core, module runtime hashes, config ID, ABI, source commit, finalized block/hash, exact SDK and lockfile, operator, flag state, residual risks and test artifacts. Keep application and signer kill switches independent. Rollback cannot reverse already finalized ATP operations.

Do not copy `sinera-agent-signer` secrets into MCP or enable its `SINERA_AGENT_EXECUTION_ENABLED` flag as part of a build. Missing evidence = `NO-GO`.