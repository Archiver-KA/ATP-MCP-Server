# Authentication

OAuth 2.1 resource-server validation. `IMPLEMENTED_TESTED` locally ([`tests/security/auth-denial.test.ts`](../../tests/security/auth-denial.test.ts), [`auth-handoff.test.ts`](../../tests/security/auth-handoff.test.ts), [`auth-config.test.ts`](../../tests/security/auth-config.test.ts)); never exercised against a real authorization server.

| File | Role |
| --- | --- |
| [`bearer.ts`](bearer.ts) | RFC 6750 header extraction (one header, no query token) and RFC 9728 `WWW-Authenticate` challenges with stable reason codes |
| [`jwt-verifier.ts`](jwt-verifier.ts) | Issuer, audience = resource URL, asymmetric algorithms, fixed JWKS, lifetime and time bounds, client and scope parsing, client-registry lookup that fixes the application |
| [`metadata.ts`](metadata.ts) | Protected-resource metadata document and its two well-known paths |
| [`auth-info.ts`](auth-info.ts) | Hands the verified caller to the SDK as an opaque handle; the raw token is replaced by a constant |

The application and tenant are resolved **server-side**: the application only from the client registry, the tenant/account only by the owning backend. OIDC or application identity is never Root ownership. The inbound bearer is never forwarded. Check list: [docs/security/AUTHORITY.md](../../docs/security/AUTHORITY.md).
