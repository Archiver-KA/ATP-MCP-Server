# Verification Strategy

**Status: NOT IMPLEMENTED / NO TESTS RUN.** Follow [NEGATIVE_TEST_MATRIX.md](NEGATIVE_TEST_MATRIX.md).

Verify independently: official MCP 2026-07-28 transport, schema conformance, OAuth resource audience, application and tenant isolation, ATP scope and state guards, signer separation, backend-owned idempotency, ambiguous transaction reconciliation, reorg/finality, logging redaction and kill switches.

Required evidence per test run: exact commit SHA, dependency lock hash, deployment manifest, fixture ID, command, environment, expected/actual effects and source block hash. A mocked successful read or synthetic `eth_call` does not prove execution or settlement.