# Telemetry Contract

Future logs/traces capture request correlation, redacted principal/app/tenant, tool name, policy decision, jobRef reference, elapsed time, error category, canonical chain locator and finality evidence.

Never log prompts, credentials, Privy authorization signatures, signer leases, private keys or raw signed payloads. Audit is observation, not authority. Choose OpenTelemetry/exporter and retention only after hosting review; test log redaction. **UNIMPLEMENTED**.