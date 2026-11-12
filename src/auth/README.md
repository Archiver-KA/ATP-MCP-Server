# OAuth Resource-Server Contract

Validate issuer/keys, audience/resource, expiry, client, subject and tool scopes for each MCP call. Resolve application/tenant **server-side** and return a typed authenticated caller context. OIDC/application identity is never automatic Root ownership.

Do not forward inbound MCP bearer tokens to a backend; use independently reviewed downstream authentication. Reject forged/wrong audience, expired, mismatched client, cross-app access and unrecognized claims. Never log credentials. **UNIMPLEMENTED**.