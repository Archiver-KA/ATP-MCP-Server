# Changelog

All notable changes to this repository. Dates are ISO. Evidence labels follow [docs/README.md](docs/README.md): `IMPLEMENTED_TESTED` means committed source plus local tests against in-memory fakes, not a deployment or a live verification.

## 0.1.0 - unreleased

Not released, not deployed. The package is `private`.

### Added

- **Server** (`IMPLEMENTED_TESTED`, local): remote MCP `2026-07-28` server on the official TypeScript SDK v2 (`@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/node` 2.1.2), Streamable HTTP in JSON response mode, legacy handshake rejected, stateless (a fresh MCP server per request). Web-standard app (`src/app.ts`) with a Node entry (`src/main.ts`), graceful shutdown, `/healthz`.
- **Configuration** (`src/config.ts`, `.env.example`): 19 `ATP_MCP_*` variables, fail-closed validation that never echoes values, redacted startup summary, gates default OFF.
- **HTTP guards** (`src/transport/http.ts`, `src/app.ts`): Host and Origin allow-lists, exact CORS, bounded body counting, content-type check, hardening headers, correlation id, bearer stripped before the SDK.
- **OAuth resource server** (`src/auth/`): RFC 9068 JWT validation (issuer, audience = resource URL, fixed JWKS, asymmetric algorithms only, lifetime and clock bounds), RFC 6750 bearer extraction and challenges, RFC 9728 protected-resource metadata, server-side client registry that selects the application, caller hand-off to the SDK without the raw token.
- **Policy** (`src/policy/`): fixed tool-policy table (scope, risk class, backend need, rate cost), exact-scope matching, operator gates for preflight and execution, deployment-locator check before any chain call.
- **Six fixed tools** (`src/tools/`): `atp_get_atom`, `atp_get_delegation_session`, `atp_get_execution_attempt`, `atp_simulate_authorized_action`, `atp_request_authorized_execution`, `atp_get_execution_result`; strict zod input and output schemas; one pipeline (input re-validation, rate limit, policy, backend selection, handler, output validation, audit); conservative execute-path error mapping to `RECONCILIATION_REQUIRED`.
- **Chain reader** (`src/adapters/chain/`): read-only viem reader for the pinned `bsc-testnet-20261008` deployment (chain 97): finalized block pinned by hash, staleness and replacement checks, runtime code length + keccak256 + SHA-256 verification, strict ABI decoding. Pin and ABI fragments derived offline from ATP Protocol Docs artefacts with recorded sha256 provenance.
- **Application adapter** (`src/adapters/app/`): HTTP client for the proposed Application Adapter API v1 (fixed paths, no redirects, no retries, closed schemas, error table), and a blocked backend answering `BLOCKED_INTEGRATION`.
- **Telemetry** (`src/telemetry/`): allow-listed JSON-lines audit sink, salted subject pseudonyms, free-text redaction.
- **Runtime** (`src/runtime/`, `src/core/rate-limit.ts`): static per-application gates and an in-process bounded token-bucket limiter with one charge model.
- **Contracts and tooling**: shared vocabulary and ports in `src/core/`; generated tool JSON Schemas with hashes in `schemas/tools/` (`scripts/generate-schemas.ts`, `npm run schemas:generate`); OpenAPI 3.1 proposal `schemas/application-adapter-api-v1.openapi.json` (`DESIGN_PROPOSAL`); synthetic generated examples in `examples/`.
- **Tests**: `tests/contracts`, `tests/security`, `tests/integration` with fakes in `tests/helpers`. Snapshot on 2026-11-13: see [README.md](README.md) for the recorded counts.
- **Deployment plan**: `deploy/Dockerfile` and `deploy/DEPLOYMENT.md` (Node 22 container; no deployment exists).
- **Documentation**: all documents aligned to the code; new user guides under `docs/guides/`; threat model mapped to tests; negative-test matrix with status and evidence; release-gate statuses; source register with inspected revisions and pinned versions.

### Fixed (independent security review, before release)

- **One caller-identity grammar** (`CALLER_IDENTITY_PATTERN` in `src/core/references.ts`: visible ASCII without spaces, 1-255): the token verifier denies a `sub` or client id outside it (`TOKEN_SUBJECT_INVALID` / `TOKEN_CLIENT_MALFORMED`, 401, zero downstream calls), `ATP_MCP_AUTH_ISSUER` must satisfy it, and the backend adapter's caller pre-flight and the OpenAPI `CallerAssertion` use the same pattern (previously the verifier accepted inner spaces and the adapter allowed up to 512).
- **Provably-not-sent vs. outcome unknown**: `atp_request_authorized_execution` reports adapter failures raised before `fetch` (`PRE_SEND_REASON_CODES`: `EXECUTION_NOT_SENT`, `CALLER_ASSERTION_INVALID`, `JOB_REF_INVALID`, `REQUEST_ID_INVALID`) as their own category instead of `RECONCILIATION_REQUIRED`; never retry-safe. Every other failure on that path is still `RECONCILIATION_REQUIRED`.
- **Node entry tested as run**: `createNodeServer` in `src/main.ts` is the one server construction used by `main()` and the Node-entry tests; a raw-socket test proves duplicate `Authorization` headers are refused (`AUTHORIZATION_HEADER_MULTIPLE`). A duplicate `Host` fails closed with the SDK adapter's bare 500 (no hardened headers or audit line).
- **Startup log**: `startup_config` reports `rpcConfigured` instead of the RPC origin (providers embed keys in hostnames).
- **Examples**: `examples/cross-tenant-denial.json` shows the real `REFERENCE_NOT_ACCESSIBLE` code (exported from `src/core/errors.ts`) instead of a test-only code.
- **Documentation**: security-model limitations for number-pinned chain reads, existence-only `ATOM_OBSERVED`, and permissive `typ` / multi-audience token acceptance.

### Not done / outstanding

- No live chain read (the sandbox could not reach any BSC testnet RPC); no testnet execution.
- No official MCP conformance-suite run and no third-party host test.
- No application implements the adapter API (Sinera has no service route or machine scope; Dashboard has no job ledger, signer or service API).
- No deployment, no independent security review, no incident drill.
