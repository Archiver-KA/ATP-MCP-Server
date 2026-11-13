# Operations

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment. Status: the container plan and the behaviours below are `IMPLEMENTED_TESTED` locally or described from source; **no deployment exists** and the incident runbook is a draft.

Reading order: [Configuration](configuration.md) → this page → [Security model](security-model.md).

## Deployment topology

Recorded form: a Node 22 container (`deploy/Dockerfile`, `node dist/main.js`) behind a TLS-terminating reverse proxy. Full plan: [`deploy/DEPLOYMENT.md`](../../deploy/DEPLOYMENT.md). Summary:

```text
client --HTTPS--> reverse proxy / load balancer --HTTP, private network--> container :8080
                                                                              |-- egress --> JWKS host
                                                                              |-- egress --> chain RPC host
                                                                              '-- egress --> backend origin(s)
```

| Item | Rule |
| --- | --- |
| Image | Multi-stage build; runtime image has production dependencies only, runs as the unprivileged `node` user, needs no writable path, exposes 8080, has a `/healthz` health check. Pin the base image by digest before release. |
| Proxy | Forward the original public `Host` (checked against `ATP_MCP_ALLOWED_HOSTS`); do not add or rewrite `Authorization` or `Origin`; enforce its own size and time limits; expose `POST <resource path>` and `GET /.well-known/oauth-protected-resource[/<path>]`; make `/healthz` reachable by the orchestrator only. |
| Container | Speaks plain HTTP on a private port; must not be reachable except from the proxy. |
| Replicas | State is per process (rate limiter only). Durable job state lives in the owning backend, never here. |
| Other runtimes | The app is a web-standard `fetch(Request) => Response`; a fetch-native entry could wrap it, but none is provided and other runtimes are unverified. |

## Egress allow-list

Exactly these destinations, nothing else; deny cloud metadata addresses and private ranges not listed:

1. the host of `ATP_MCP_AUTH_JWKS_URL` (key-set fetch);
2. the host of `ATP_MCP_RPC_URL` (read-only chain RPC);
3. the host of each configured `ATP_MCP_*_BACKEND_URL`.

No tool argument can name a URL, and the code requests only constant paths on the configured origins with redirects disabled. The code does **not** itself reject private/metadata IP ranges or pin DNS for those hosts; the network allow-list is the control ([security model](security-model.md)).

## Logging and audit

Output is JSON lines on stdout. At start: one `startup_config` line (redacted summary) and a `listening` line. Each audit line comes from [`src/telemetry/audit-sink.ts`](../../src/telemetry/audit-sink.ts) and contains only allow-listed fields; any other property is dropped.

| Field | Content |
| --- | --- |
| `ts` | ISO timestamp |
| `event` | `tool_call`, `auth_denied`, `http_rejected`, `startup`, or `invalid` for a malformed event |
| `correlationId` | The id returned to the client in `X-Correlation-Id` and forwarded to a backend as `X-ATP-MCP-Request-Id` |
| `tool`, `application`, `clientId` | Tool name; `sinera` / `dashboard`; verified OAuth client id |
| `subject` | **Pseudonym**: `sha256:` plus 32 hex characters of a salted hash (salt = `ATP_MCP_LOG_SUBJECT_SALT`); stable per subject and salt |
| `decision` | `ALLOW` / `DENY` |
| `outcome` | Job `kind`, result `status`, or `ERROR` |
| `errorCategory`, `reasonCode` | From the closed vocabularies only |
| `jobRef` | Validated reference, when the call had one |
| `chainId`, `blockNumber` | Evidence of a chain read |
| `elapsedMs` | Duration |
| `internalDetail` | Redacted diagnostic text, at most 512 characters |

Redaction ([`src/telemetry/redact.ts`](../../src/telemetry/redact.ts)) removes: URL userinfo, query and fragment; `Bearer`/`Basic` credentials and `key=value` pairs for credential-named keys; JWT-shaped strings; hex runs of 64 or more digits (so 32-byte hashes vanish from *free text*; they travel in dedicated fields); UUIDs; any other long opaque token that mixes letters and digits; control characters. Identifier fields that do not match their grammar are dropped, not echoed. The sink never throws, and a failing sink never changes a tool result.

Never in logs by construction: bearer tokens, prompts, tool arguments wholesale, service credentials, leases, signatures, raw upstream bodies. Tested in [`tests/security/redaction-audit.test.ts`](../../tests/security/redaction-audit.test.ts) and the output-safety tests in [`tests/contracts/tools-semantics.test.ts`](../../tests/contracts/tools-semantics.test.ts). The log line is observation, not authority.

To follow one request: take the `correlationId` from the client's `X-Correlation-Id` header or the error result and search the audit lines (and the backend's logs for the same `X-ATP-MCP-Request-Id`).

## Rate limiting

A token bucket per verified caller, keyed by a hash of `(issuer, subject, clientId)`; capacity and refill per minute are both `ATP_MCP_RATE_LIMIT_PER_MINUTE` (default 60). Cost model ([`src/core/rate-limit.ts`](../../src/core/rate-limit.ts)): the transport charges 1 for every authenticated MCP request; a `tools/call` adds a surcharge so its total equals the tool's cost.

| Tool | Total cost |
| --- | --- |
| `atp_get_atom`, `atp_get_delegation_session`, `atp_get_execution_attempt`, `atp_get_execution_result` | 1 |
| `atp_simulate_authorized_action` | 3 |
| `atp_request_authorized_execution` | 5 |

A refusal is HTTP 429 (`Retry-After: 60`) at the transport or a `RATE_LIMITED / RATE_LIMIT_EXCEEDED` tool result (retry-safe) with zero downstream calls. Because a cost above the bucket capacity is always refused, a value below 3 disables preflight and a value below 5 disables execution calls (derived from the limiter code, not separately tested).

Limits of the limiter, stated plainly: it is **per process**; buckets reset on restart; with more than 50 000 live keys the least-recently-used key is evicted and restarts full; replicas do not share it. It is a bounded-work guard, not an authority and not an idempotency mechanism. Enforce quotas at the proxy as well.

## Kill switches and levers

| Lever | Effect | Notes |
| --- | --- | --- |
| Remove an application from `ATP_MCP_EXECUTION_ENABLED_APPS` and restart | Execution denied (`BLOCKED_POLICY / EXECUTION_DISABLED`) | Does not cancel anything already sent to a backend |
| Remove from `ATP_MCP_PREFLIGHT_ENABLED_APPS` and restart | Preflight denied | |
| Remove a client from `ATP_MCP_CLIENTS` and restart | All tools denied to that client (403) | Fastest MCP-side containment of a compromised client |
| Unset the backend URL and token (and remove the gate entries) and restart | That application's tools answer `BLOCKED_INTEGRATION` | |
| Stop the service | Everything unavailable | `SIGTERM` drains in-flight requests; forced exit after 15 s |

These are MCP's levers only. The application backend's and the signer's kill switches are independent and owned by their operators; MCP neither controls nor replaces them. See the draft [incident runbook](../operations/INCIDENT_RUNBOOK.md).

## Upgrade procedure

1. Read the [changelog](../../CHANGELOG.md) and the diff of `package-lock.json`. Dependencies are exact-pinned; update them deliberately, never by range.
2. `npm ci`, `npm run typecheck`, `npm test`, `npm run build`.
3. Regenerate the published schemas and check them: `npm run schemas:generate`, then `npm run schemas:check`. A changed schema, description, annotation or policy row changes `schemas/tools/CATALOG.sha256`; decide whether `CATALOG_VERSION` must change and tell client developers. If examples changed intentionally: `ATP_UPDATE_EXAMPLES=1 npx vitest run tests/contracts/tools-examples.test.ts`.
4. Compare the new `.env.example` with your environment; a new variable must be validated and documented before use.
5. Roll out one replica, watch the `startup_config` line and audit lines, then the rest. Gates stay as they were.
6. After a change to the pinned deployment (`src/adapters/chain/deployment.ts`) or to the SDK version, repeat the [release checklist](../operations/RELEASE_GATES.md).

## Troubleshooting by error category

Use the `reasonCode` and `correlationId`. "Client" rows concern the caller; "Operator" rows the deployment.

| Category | Typical reason codes | Meaning | Who acts and how |
| --- | --- | --- | --- |
| HTTP 401 | `TOKEN_*`, `AUTHORIZATION_*` | Token missing or invalid | Client: obtain a token with audience = resource URL ([Authorization](authorization.md)). Operator: check issuer, JWKS URL, algorithms, clock skew |
| HTTP 403 | `CLIENT_NOT_REGISTERED`, `SCOPE_INSUFFICIENT`, `HOST_NOT_ALLOWED`, `ORIGIN_NOT_ALLOWED` | Not authorized here, or a guard rejected the request | Operator: registry, `ATP_MCP_ALLOWED_HOSTS` / `_ORIGINS`, proxy `Host` forwarding |
| HTTP 503 | `AUTH_UNAVAILABLE` | Key set unreachable | Operator: egress to the JWKS host, JWKS availability |
| HTTP 429 / `RATE_LIMITED` | `RATE_LIMITED`, `RATE_LIMIT_EXCEEDED`, `BACKEND_RATE_LIMITED` | Throttled | Client: wait and retry (retry-safe) |
| `FORBIDDEN` | `INSUFFICIENT_SCOPE` | Token lacks the tool's exact scope | Client: re-authorize with the scope |
| `FORBIDDEN` | `CALLER_NOT_LINKED`, `REFERENCE_NOT_ACCESSIBLE` | The backend does not know the caller, or the reference is not the caller's (or does not exist) | Application owner / user: account linking, correct reference |
| `INVALID_INPUT` | `INPUT_SCHEMA_VIOLATION`, `REQUEST_ID_REUSED`, `ATOM_ID_INVALID` | Bad argument | Client: fix the request against the schema |
| `UNSUPPORTED_DEPLOYMENT` | `CHAIN_NOT_PINNED`, `ATOM_CORE_NOT_PINNED`, `RUNTIME_HASH_MISMATCH`, `CHAIN_ID_MISMATCH`, `PROTOCOL_VERSION_MISMATCH` | Wrong deployment, or the RPC points at another chain or an unexpected contract | Client: use the pinned chain and AtomCore. Operator: check `ATP_MCP_RPC_URL` points at chain 97; a runtime mismatch is a security event, do not bypass |
| `BLOCKED_INTEGRATION` | `<APP>_BACKEND_CONTRACT_NOT_CONFIGURED`, `BACKEND_BLOCKED_INTEGRATION` | No backend configured or the backend declines | Operator/application owner: expected today; see [adapter API](application-adapter-api.md) |
| `BLOCKED_POLICY` | `PREFLIGHT_DISABLED`, `EXECUTION_DISABLED`, `BACKEND_BLOCKED_POLICY` | Gate off, or backend policy | Operator: gate is OFF by default and only the release process turns it on |
| `BLOCKED_AUTHORITY` | `BACKEND_BLOCKED_AUTHORITY` | The backend found no authority for the job | Application owner |
| `STALE_STATE` | `FINALIZED_BLOCK_STALE`, `FINALIZED_BLOCK_IN_FUTURE`, `OBSERVATION_BLOCK_REPLACED`, `BACKEND_STALE_STATE` | Chain evidence too old, clock skew, or block replaced | Client: retry (reads are retry-safe). Operator: RPC lag or host clock |
| `RECONCILIATION_REQUIRED` | `EXECUTION_OUTCOME_UNKNOWN`, `BACKEND_RESPONSE_INVALID`, `BACKEND_RECONCILIATION_REQUIRED` | An execution request may have taken effect | **Do not resend.** Read the job's attempt and result; the application owner reconciles. MCP never decides no-effect |
| `DEPENDENCY_UNAVAILABLE` | `CHAIN_RPC_FAILED`, `CHAIN_RPC_TIMEOUT`, `CHAIN_RESPONSE_MALFORMED`, `BACKEND_UNAVAILABLE`, `BACKEND_TIMEOUT`, `BACKEND_UNREACHABLE`, `BACKEND_SERVICE_AUTH_FAILED`, `OUTPUT_VALIDATION_FAILED`, `UNCLASSIFIED_FAILURE` | An upstream failed or answered something the strict validators refused | Operator: egress, RPC and backend health, backend credential (`BACKEND_SERVICE_AUTH_FAILED` is MCP's own credential), contract mismatch (`*_INVALID`, `*_MISMATCH`); the audit `internalDetail` carries a redacted hint |

Startup failures print `{"event":"startup_failed","message":"Invalid configuration: ATP_MCP_<NAME>: ..."}` naming the variable; any other cause prints only `startup failed`.
