# Deployment — ATP MCP Server (Node container)

**Status:** deployment *plan*. No environment, hostname, credential or CI
release exists. A running container does not satisfy execution readiness;
see [release gates](../docs/operations/RELEASE_GATES.md).

## Hosting decision

Recorded as a **Node 22 container** (`deploy/Dockerfile`, `node dist/main.js`).
The application is a web-standard `fetch(Request) => Response` (`createAtpMcpApp`
in `src/app.ts`); `src/main.ts` is only a `node:http` wrapper. A fetch-native
entry (for example a Cloudflare Worker) could wrap the same app later, but no
Worker configuration is provided and none is assumed. Any such runtime must
be re-verified for crypto, body limits, timeouts and outbound controls first.

Build: `docker build -f deploy/Dockerfile -t atp-mcp-server .` (from the repo root).
The image runs as the unprivileged `node` user, needs no writable paths and
listens on `0.0.0.0:8080` inside the container. Pin the base image by digest.
A repository-root `.dockerignore` (excluding `node_modules`, `.env*`, `.git`,
`dist`, `tests`, `docs`) is required before building and is not part of `deploy/`.

## Required environment

All variables use the `ATP_MCP_` prefix. They are validated at startup; an
invalid value stops the process with an error naming the variable, never its
value. See `.env.example` for placeholders.

| Variable | Required | Notes |
| --- | --- | --- |
| `RESOURCE_URL` | yes | Canonical public URL of the MCP endpoint; the token audience (RFC 8707) and RFC 9728 `resource`. https. |
| `AUTH_ISSUER` | yes | Exact `iss` value. https. |
| `AUTH_JWKS_URL` | yes | Fixed https JWKS URL. Keys are never fetched from a URL inside a token. |
| `AUTH_ALGORITHMS` | no | Default `ES256,RS256,EdDSA`. Asymmetric only. |
| `CLIENTS` | no | JSON `clientId -> { "application": "sinera" \| "dashboard" }`. Empty = every token denied. |
| `ALLOWED_HOSTS` | no | Public Host values; default = host of `RESOURCE_URL`. |
| `ALLOWED_ORIGINS` | no | Exact browser origins; default none (no CORS). |
| `MAX_BODY_BYTES` | no | Default 65536, hard cap 1048576. |
| `RPC_URL` | yes | Chain RPC (https, no userinfo). |
| `SINERA_BACKEND_URL` / `SINERA_BACKEND_TOKEN` | pair, optional | Unset = Sinera tools answer `BLOCKED_INTEGRATION`. |
| `DASHBOARD_BACKEND_URL` / `DASHBOARD_BACKEND_TOKEN` | pair, optional | Unset = Dashboard tools answer `BLOCKED_INTEGRATION`. |
| `PREFLIGHT_ENABLED_APPS`, `EXECUTION_ENABLED_APPS` | no | **Default empty = OFF.** Enabling an app without its backend is a startup error. |
| `RATE_LIMIT_PER_MINUTE` | no | Default 60 per (issuer, subject, client). In-process; per replica. |
| `HOST`, `PORT` | no | Container sets `0.0.0.0:8080`. |
| `LOG_SUBJECT_SALT` | yes | Salt for pseudonymised subjects in audit logs. |

## Secrets (names only)

Inject from a secret manager; never bake into the image or commit:

- `ATP_MCP_RPC_URL` (treat as secret when the provider key is in the path)
- `ATP_MCP_SINERA_BACKEND_TOKEN`
- `ATP_MCP_DASHBOARD_BACKEND_TOKEN`
- `ATP_MCP_LOG_SUBJECT_SALT`

The server holds no signer key, wallet key, lease token or Sinera signer
secret, and never calls the Sinera signer `/attempts` endpoint. The inbound
MCP bearer token is never forwarded to any backend.

## Network

**Ingress:** HTTPS only, terminated at a reverse proxy / load balancer in
front of the container. The proxy must:

- forward the original public `Host` (it is checked against `ALLOWED_HOSTS`);
- not add or rewrite `Authorization` / `Origin`;
- enforce its own request-size and timeout limits (the app enforces
  `MAX_BODY_BYTES`, 10 s header and 30 s request timeouts as a second line);
- expose only `POST <resource path>`, `GET /.well-known/oauth-protected-resource[/<path>]`;
  `/healthz` should be reachable from the orchestrator only.

The container itself speaks plain HTTP on its private port and must not be
reachable from outside the proxy.

**Egress allow-list (exact hosts, nothing else):**

1. the host of `AUTH_JWKS_URL` (key-set fetch, 3 s timeout, 30 s cooldown);
2. the host of `RPC_URL` (finalized-block chain reads);
3. the host of each configured `*_BACKEND_URL` (only when configured).

Deny everything else, including cloud metadata addresses and RFC 1918 ranges
not listed above. No tool argument can name a URL.

## Operations

- **Health:** `GET /healthz` → constant `{"status":"ok"}`; no version or config.
- **Logs:** stdout JSON lines; one redacted `startup_config` line (secrets shown
  as `[REDACTED]`, RPC as origin only) and audit events with reason codes only.
- **Shutdown:** `SIGTERM` stops accepting connections, drains in-flight
  requests, and exits; forced exit after 15 s.
- **Kill switch:** execution and preflight are OFF unless the operator lists the
  application in the corresponding `*_ENABLED_APPS` variable; removing it and
  restarting turns the capability off. Rate-limit state is per replica.
