# Configuration

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment. Status: `IMPLEMENTED_TESTED` locally ([`tests/security/auth-config.test.ts`](../../tests/security/auth-config.test.ts)).

Reading order: [Authorization](authorization.md) → this page → [Operations](operations.md).

Source of truth: [`src/config.ts`](../../src/config.ts) (`loadConfig`), with placeholders in [`.env.example`](../../.env.example). Only `src/config.ts` and `src/main.ts` read the process environment. The server does not read a `.env` file itself; start it with `node --env-file=.env dist/main.js` or inject variables through your platform.

## Rules

- Every variable has the prefix `ATP_MCP_`. Values are trimmed; an empty value counts as unset.
- Validation is fail-closed at startup. An invalid or contradictory value stops the process with an error that names the variable and **never echoes the value** (values can be credentials).
- The startup log line `startup_config` is a redacted summary: secrets appear only as presence or `[REDACTED]`; the RPC URL appears only as `rpcConfigured: true` (providers embed keys in the hostname as well as the path); backend URLs, which must be bare origins, appear by origin.
- Gates default OFF. An empty client registry denies every token.

## Variables

"Required" means the process refuses to start without it.

| Variable | Required | Default | Validation | Effect |
| --- | --- | --- | --- | --- |
| `ATP_MCP_RESOURCE_URL` | **yes** | none | Absolute URL; https (http only for `localhost`, `127.0.0.1`, `[::1]`); no userinfo, query or fragment; path must not contain `/.well-known/` or be `/healthz`; trailing slash removed | Canonical identity of the MCP endpoint: the path the endpoint is served on, the RFC 9728 `resource`, and the **required token audience**. |
| `ATP_MCP_AUTH_ISSUER` | **yes** | none | https URL, no userinfo, query or fragment; at most 255 visible ASCII characters without spaces (the caller-identity grammar forwarded to backends); kept exactly as written | Exact `iss` a token must carry; advertised as the authorization server in the metadata. |
| `ATP_MCP_AUTH_JWKS_URL` | **yes** | none | https URL, no userinfo or fragment | The only place signing keys are fetched from (3 s timeout, 30 s cooldown, 10 min cache; `jku`/`x5u` never followed). |
| `ATP_MCP_AUTH_ALGORITHMS` | no | `ES256,RS256,EdDSA` | Comma list drawn from `ES256, ES384, ES512, RS256, RS384, RS512, PS256, PS384, PS512, EdDSA, Ed25519`; duplicates removed; anything else (including HS*, `none`) is an error | Algorithms accepted for token signatures. |
| `ATP_MCP_CLIENTS` | no | empty | JSON object `{ "<clientId>": { "application": "sinera" \| "dashboard" } }`; client id 1-255 characters of `A-Za-z0-9._:@-/`; no extra keys | Registry of verified OAuth client ids and the application each belongs to. **Empty or absent: every token is denied.** |
| `ATP_MCP_ALLOWED_HOSTS` | no | host (with port) of `RESOURCE_URL` | Comma list of lowercase `hostname` or `hostname:port` (IPv6 in brackets) | Accepted `Host` header values (DNS-rebinding guard). An entry without a port matches any port. |
| `ATP_MCP_ALLOWED_ORIGINS` | no | none (no CORS) | Comma list of exact origins `scheme://host[:port]`; https, or http for loopback; no path, wildcard or trailing characters | Browser origins allowed to call the endpoint. A request with another `Origin` is rejected; none present means a non-browser client. |
| `ATP_MCP_MAX_BODY_BYTES` | no | `65536` | Integer 1024-1048576 (hard cap) | Maximum request body, counted while reading. |
| `ATP_MCP_RPC_URL` | **yes** | none | https URL (no http, not even loopback); no userinfo or fragment | Chain JSON-RPC endpoint for the read-only reader. **Secret** if the provider key is in the hostname or path; never logged (only `rpcConfigured`). |
| `ATP_MCP_SINERA_BACKEND_URL` | pair | unset | https URL, no userinfo, query or fragment; must be an origin without a path (rejected at startup by name) | Origin of the Sinera backend that implements the [adapter API](application-adapter-api.md). Unset: Sinera tools answer `BLOCKED_INTEGRATION`. |
| `ATP_MCP_SINERA_BACKEND_TOKEN` | pair | unset | 32-4096 printable non-space characters; required iff the URL is set | Per-application service credential sent as `Authorization: Bearer` to that backend only. **Secret.** |
| `ATP_MCP_DASHBOARD_BACKEND_URL` | pair | unset | as above | Same for Dashboard. No Dashboard backend implements the contract today. |
| `ATP_MCP_DASHBOARD_BACKEND_TOKEN` | pair | unset | as above | **Secret.** |
| `ATP_MCP_PREFLIGHT_ENABLED_APPS` | no | empty (OFF) | Comma list of `sinera`, `dashboard`; an application listed without a configured backend is a startup error | Applications for which `atp_simulate_authorized_action` may run. |
| `ATP_MCP_EXECUTION_ENABLED_APPS` | no | empty (OFF) | same | Applications for which `atp_request_authorized_execution` may run. Independent of the preflight gate. |
| `ATP_MCP_RATE_LIMIT_PER_MINUTE` | no | `60` | Integer 5-100000 (the lower bound keeps the most expensive tool, cost 5, possible) | Token-bucket capacity and refill per minute for each verified caller (issuer, subject, client). In process; per replica. See [Operations](operations.md#rate-limiting). |
| `ATP_MCP_HOST` | no | `127.0.0.1` | IPv4 literal, `::`, `::1` or `localhost` | Listen address. The container image sets `0.0.0.0`. |
| `ATP_MCP_PORT` | no | `8080` | Integer 1-65535 | Listen port. |
| `ATP_MCP_LOG_SUBJECT_SALT` | **yes** | none | At least 16 characters | Salt used to pseudonymise token subjects in audit lines. **Secret.** Changing it changes every pseudonym. |

19 variables in total.

## Secrets

Inject these from a secret manager; never commit or bake into an image: `ATP_MCP_RPC_URL` (when it carries a key), `ATP_MCP_SINERA_BACKEND_TOKEN`, `ATP_MCP_DASHBOARD_BACKEND_TOKEN`, `ATP_MCP_LOG_SUBJECT_SALT`. `.env` files are git-ignored (`.gitignore` keeps only `.env.example`). The server holds **no** signer key, wallet key, Privy credential or lease token, and never forwards the inbound MCP bearer.

## Gates

| Gate | Variable | Default | Turning it on requires |
| --- | --- | --- | --- |
| Preflight | `ATP_MCP_PREFLIGHT_ENABLED_APPS` | OFF | A configured backend for the application, and a token with `atp:preflight`. Release-gate G3 status: `BLOCKED`. |
| Execution | `ATP_MCP_EXECUTION_ENABLED_APPS` | OFF | A configured backend, a token with `atp:execute`, and written owner authorization ([release gates](../operations/RELEASE_GATES.md), G4 `BLOCKED`). |

Gates are static: they are read at startup and change only by restart. They are checked on every call; a gate that errors denies. Enabling a gate does not grant ATP authority, and the owning backend independently decides each request.

## Fixed constants (not configurable)

Token clock tolerance 30 s and maximum lifetime 24 h; backend request deadline 10 s and response cap 64 KiB ([`src/adapters/app/http.ts`](../../src/adapters/app/http.ts)); chain reader finalized-block window 120 s, whole-read deadline 10 s, up to 64 cached code verifications ([`src/adapters/chain/reader.ts`](../../src/adapters/chain/reader.ts)); at most 50 000 live rate-limit keys ([`src/main.ts`](../../src/main.ts)); Node server limits (header 10 s, request 30 s, 16 KiB headers) in `src/main.ts`. Changing them is a code change.

## Example (placeholders only)

See [`.env.example`](../../.env.example). All hosts there use the reserved `.invalid` suffix and `REPLACE_*` markers; they start the process but cannot authenticate a real token or reach a real chain.
