# MCP Tool Contract

Implement only the fixed [tool catalog](../../docs/protocol/TOOL_CATALOG.md) after exact schema review. Tool logic is validation → authorization → bounded application adapter → sanitized evidence.

Reads carry source/finality. Preflight never signs. A write request, if separately approved, accepts only non-secret `jobRef` and replay ID—not raw calldata, signature, amount, payee, signer's lease or arbitrary URL. Unknown results are `RECONCILIATION_REQUIRED`, not success. **UNIMPLEMENTED**.