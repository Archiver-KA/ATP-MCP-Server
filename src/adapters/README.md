# Platform Adapter Contract

Adapters connect one authenticated application context to a reviewed backend or canonical chain read service. Sinera's internal signer accepts `POST /attempts {jobId,leaseToken}` **only from its backend**, not MCP. Dashboard backend and developer identity are unverified and BLOCKED.

No shared application credentials, untrusted RPC URLs or token passthrough. Pin chain/Core/config/ABI/runtime hash and finality in read adapters. Test endpoint whitelist, caller isolation, backend errors, stale state, same-Root-in-two-apps and failed session checks. **UNIMPLEMENTED**.