# ATP MCP Server

**Status:** IMPLEMENTED_TESTED locally (in-memory fakes only) · **NOT DEPLOYED** · **Execution:** gated OFF by default · **Application backends:** BLOCKED (no application implements the adapter API) · **Target protocol:** MCP `2026-07-28` · **ATP reference:** 2.4.0 (BSC Testnet chain 97) · **Updated:** 2026-11-13

This repository contains a single remotely accessible Model Context Protocol (MCP) server for **Sinera App**, **ATP Dashboard Client** and explicitly authorized external Agent clients. The server is **implemented in TypeScript and tested locally**. It is *not* deployed, has never read a live chain, has never executed anything on a testnet, has had no independent security review, and is *not* an executable wallet, bridge, signing service, authority registry or security certification.

`IMPLEMENTED_TESTED` in this repository means exactly: committed source plus reproducible local tests against in-memory fakes (fake JSON-RPC, fake application backend, locally minted JWTs), in the environment stated below. It does not mean deployed, live-verified or release-approved.

## Mission

Give Agents a standard MCP interface to inspect ATP facts and, **only after verified, bounded Root delegation and application-level commercial authorization**, request approved ATP actions through the owning application's trusted execution service. An Agent can use CAEM Skills for semantic planning and MCP tools for deterministic read/preflight/execution workflows **without promoting a Skill's output into authority**.

```text
Sinera App        ATP Dashboard Client       Authorized MCP hosts / Agents
     \                   |                       /
      +------------------+----------------------+
                         | HTTPS / Streamable HTTP (JSON response mode)
                         v
                  ATP MCP Server                         (this repository)
        [OAuth resource server / request authorization]
        [fixed tool definitions / strict input & output schemas]
        [application chosen from a server-side client registry]
                |                                |
   chain reader (read-only,          application adapter (HTTP client of
   finalized block, pinned runtime)  "Application Adapter API v1")
                |                                |
        BSC Testnet RPC            Sinera backend / Dashboard backend
        (UNVERIFIED live)          (adapter API NOT IMPLEMENTED by either)
                                                 |
                                   signer, session / Root revalidation,
                                   job ledger, reconciliation  (application-owned)
```

**Non-negotiable:** MCP authentication never grants on-chain rights; MCP is neither the signer nor the commercial lifecycle writer. The existing Sinera signer is an internal, job-driven Worker that accepts only `{jobId, leaseToken}` from Sinera's own backend. **This server never calls it, never holds its caller token and never sees a lease.**

## What exists now

| Layer | Path | What it does |
| --- | --- | --- |
| Shared contracts | [`src/core/`](src/core/) | `types.ts` (authority-free vocabulary, ATP enums, session action bits), `ports.ts` (`ChainReader`, `ApplicationBackend`, `FeatureGates`, `RateLimiter`, `AuditSink`), `errors.ts` (`AtpError`, 12 error categories). |
| Configuration | [`src/config.ts`](src/config.ts) | Fail-closed environment parsing (`ATP_MCP_*`); errors name the variable, never the value. |
| Composition | [`src/app.ts`](src/app.ts), [`src/main.ts`](src/main.ts) | Web-standard `fetch(Request) => Response` app with the guard order; Node `http` entry, graceful shutdown. |
| HTTP envelope | [`src/transport/http.ts`](src/transport/http.ts) | Host, Origin, bounded body, CORS allow-list, hardening headers, bearer stripping. |
| Authentication | [`src/auth/`](src/auth/) | RFC 9068 JWT validation (issuer, audience = resource URL, asymmetric algorithms, client registry), RFC 6750 bearer extraction, RFC 9728 metadata, caller hand-off to the SDK. |
| Policy | [`src/policy/`](src/policy/) | Fixed tool-policy table (scope, risk class, gate), deployment-locator check. |
| Tools | [`src/tools/`](src/tools/) | Six fixed tools, strict zod schemas, one pipeline (validate, rate limit, authorize, handler, output validation, audit), schema publication. |
| Chain adapter | [`src/adapters/chain/`](src/adapters/chain/) | Read-only viem reader: finalized block by hash, chain id, runtime code hash check against a pinned deployment, strict decoding. |
| Application adapter | [`src/adapters/app/`](src/adapters/app/) | HTTP client for the proposed Application Adapter API v1; a blocked backend that answers `BLOCKED_INTEGRATION` when none is configured. |
| Telemetry | [`src/telemetry/`](src/telemetry/) | Allow-listed JSON-lines audit sink, subject pseudonymisation, free-text redaction. |
| Runtime | [`src/runtime/`](src/runtime/) | Static per-application feature gates, in-process token-bucket rate limiter. |
| Published contracts | [`schemas/`](schemas/) | Generated tool JSON Schemas with hashes; hand-written OpenAPI of the adapter API (DESIGN_PROPOSAL). |
| Examples | [`examples/`](examples/) | Synthetic request/response snapshots generated from real tool calls. |
| Tests | [`tests/`](tests/) | 31 files in `contracts/`, `security/`, `integration/` (shared fakes in `helpers/`). |
| Deployment plan | [`deploy/`](deploy/) | Dockerfile and deployment notes. No deployment exists. |
| Guides | [`docs/guides/`](docs/guides/README.md) | User-facing guides for operators, client developers, application backend owners and reviewers. |

### Verification snapshot (2026-11-13; a snapshot, not a standing claim)

| Check | Result | Environment |
| --- | --- | --- |
| `npx vitest run` | 31 test files, 1075 tests passed | Node v22.23.4, vitest 5.1.0 |
| `npx tsc -p tsconfig.json --noEmit` | exit 0 | TypeScript 7.0.2 |
| Local smoke start with `.env.example` placeholders | `/healthz` 200, protected-resource metadata served, unauthenticated `POST /mcp` answered 401 with a `WWW-Authenticate` challenge | same sandbox, manual run |

Counts change whenever tests change; re-run the commands to refresh them.

## Quick start

Prerequisite: Node.js 22 or newer (`package.json` `engines`). Dependencies are exact-pinned in [`package.json`](package.json) and [`package-lock.json`](package-lock.json).

```bash
npm ci                    # install exact pinned dependencies
npm run typecheck         # tsc -p tsconfig.json --noEmit
npm test                  # vitest run
npm run build             # tsc -p tsconfig.build.json  -> dist/
cp .env.example .env      # placeholders only; edit values, never commit .env
node --env-file=.env dist/main.js
```

`.env.example` documents every variable; the full table is in [docs/guides/configuration.md](docs/guides/configuration.md). The server starts with all execution and preflight gates off and no application backend. Walk-through with an MCP client: [docs/guides/getting-started.md](docs/guides/getting-started.md).

## Tools

All tools are fixed; the catalog is identical for every caller. Authorization is evaluated per call. Sources: [`src/policy/tool-policy.ts`](src/policy/tool-policy.ts), [`src/tools/catalog.ts`](src/tools/catalog.ts), [`schemas/tools/catalog.json`](schemas/tools/catalog.json).

| Tool | Risk class | Required scope | Operator gate | Needs application backend |
| --- | --- | --- | --- | --- |
| `atp_get_atom` | READ | `atp:read` | none | no (chain reader only) |
| `atp_get_delegation_session` | READ | `atp:read` | none | yes (resolves `sessionRef`) |
| `atp_get_execution_attempt` | READ | `atp:read` | none | yes |
| `atp_simulate_authorized_action` | PREFLIGHT | `atp:preflight` | `ATP_MCP_PREFLIGHT_ENABLED_APPS` | yes |
| `atp_request_authorized_execution` | EXECUTE | `atp:execute` | `ATP_MCP_EXECUTION_ENABLED_APPS` | yes |
| `atp_get_execution_result` | READ | `atp:read` | none | yes (chain readback when ledger says CONFIRMED) |

Per-tool arguments, results and errors: [docs/guides/tool-reference.md](docs/guides/tool-reference.md) and [docs/protocol/TOOL_CATALOG.md](docs/protocol/TOOL_CATALOG.md). There is no raw-transaction, signing, URL-fetch or arbitrary-call tool.

## Verified inputs

| Input | Snapshot and consequence |
| --- | --- |
| [Sinera App](https://github.com/Archiver-KA/sinera-app) (inspected locally, read-only, HEAD `84bb13c`) | The signer Worker exposes only `POST /attempts {jobId, leaseToken}` to its own backend and supports **PAY** (`executeCreate`) and **ACCEPT** (`acceptOriginalWithSession`). User auth is Privy. There is **no** service-to-service route to read jobs/attempts, simulate or request execution, and no machine scope for ATP. Ledger tables `application_agent_execution_jobs` / `application_agent_execution_attempts` exist (migrations `20261103160000`, `20261104100000`, `20261105100000`). Deployment and feature-flag state remain **UNVERIFIED**. |
| [ATP Dashboard Client](https://github.com/Archiver-KA/ATP-Dashboard-Client) (inspected locally, HEAD `c1608a7`) | A Next.js developer portal (400 tracked files). Its server never signs or broadcasts; `/api/atp/*` routes are same-origin, unauthenticated and draft-preparing. No job ledger, signer, service API or MCP reference. Integration is **BLOCKED** because there is no backend contract to bind to. |
| ATP Protocol Docs (inspected locally, HEAD `a6b9b03`) | Normative specification `docs/ATP_PROTOCOL_SPECIFICATION.md`; deployment `deployments/bsc-testnet-20261008/` (manifest and `active-deployment-verification-v3.json`), chain 97; ABIs are forge outputs. It has no MCP section. This server's pin and ABI fragments are derived from these files ([`src/adapters/chain/deployment.ts`](src/adapters/chain/deployment.ts)). |
| [CAEM](https://github.com/Archiver-KA/CAEM) | CAEM IR `0.2`, ATP `2.4.0` local binding; Skills have `authorityEffect = NONE`. Cross-skill static conformance `0.1.0` records 36 fixtures and `baselineStatus = BLOCKED`, `runtimeVerified = false`. |
| MCP / SDK | Official TypeScript SDK v2: `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/node` 2.1.2 (dev: `@modelcontextprotocol/client` 2.4.0). Details: [docs/protocol/MCP_COMPATIBILITY.md](docs/protocol/MCP_COMPATIBILITY.md). |
| Chain access | The sandbox proxy blocked every BSC testnet RPC, so **no live chain read has been performed**. The reader is verified only against a fake JSON-RPC and an offline reconstruction of runtime hashes from the forge artefacts ([`tests/integration/chain-abi-provenance.test.ts`](tests/integration/chain-abi-provenance.test.ts)). |

## Canonical authority map

| Domain | Sole/controlling authority | MCP responsibility |
| --- | --- | --- |
| Atom lifecycle, status, final outcome | ATP `AtomCore` | Read and report with chain/block/finality provenance; never write derived lifecycle |
| Escrow funds and settlement | ATP `EscrowVault` / `SettlementEngine` via the bound ATP path | Never treat a tool result or transaction hash as settled |
| Registered asset inventory | ATP `AssetRegistry` | Distinguish business quantity from registered inventory quantity |
| Delegated action scope | Root-created ATP `DelegationManager` session; contract enforcement | Report session facts; the owning backend/signer verify before executing |
| Application ownership, Order, approved commercial terms, job / idempotency | Owning application's backend and ledger | Consume its approved adapter; no universal job database in MCP |
| Commercial semantic candidates | CAEM Skills and their schema-bound output | Candidate only; never elevated to agreement, signature or state |

## Invariants (MUST hold)

```text
MCP_TOKEN != ROOT_SIGNATURE
MCP_TOOL_CALL != ATP_PERMISSION
CAEM_CANDIDATE != BUSINESS_APPROVAL
MATERIALIZABLE_CAEM != EXECUTED_ATP_STATE
ORDER_ID != ATOM_ID
DELEGATE != ROOT
PROJECTION != ATOMCORE_STATE
SUBMITTED != FINALIZED
TIME_ELAPSED != STORED_STATE_TRANSITION
SAME_PACKAGE_NAME != SAME_ARTIFACT
UNKNOWN_EXECUTION != SAFE_TO_RESUBMIT
```

**Action-specific ATP 2.4 authorization** (ATP specification section 11): only `BUY_CREATE_AND_ESCROW` (bit value 1), `SELL_ACCEPT_ORIGINAL` (2), `SELL_PROPOSE_REVISION` (4), `BUY_REACCEPT_TERMS` (8) and `BUY_CONFIRM_COMPLETION` (16) are session action bits. Session authority does *not* grant cancel, dispute opening, filing, governance or arbitration signatures. `BUY_CONFIRM_COMPLETION` requires the delegated completion mode, not `ROOT_ONLY`. A function existing on-chain is **not** proof an application has implemented its safe execution adapter.

## Read this first — sequence for the next Code Agent

1. **[AGENTS.md](AGENTS.md)** — mandatory coding instructions, source hierarchy, fail-closed rules and stopping conditions.
2. **[docs/README.md](docs/README.md)** — document index and evidence-status vocabulary.
3. **[docs/guides/README.md](docs/guides/README.md)** — what the server is and how to run, configure, call and review it.
4. **[docs/architecture/README.md](docs/architecture/README.md)** — trust boundaries, request pipeline, contracts.
5. **[docs/protocol/README.md](docs/protocol/README.md)** — MCP `2026-07-28`, SDK v2 facts, implemented tool catalog.
6. **[docs/domain/README.md](docs/domain/README.md)** — ATP 2.4.0 and CAEM semantics, pinned deployment.
7. **[docs/security/README.md](docs/security/README.md)** — OAuth checks, authority layers, threat model with test mapping.
8. **[docs/integrations/README.md](docs/integrations/README.md)** — Sinera and Dashboard facts, adapter API as the proposed binding.
9. **[docs/execution/README.md](docs/execution/README.md)** — preflight, ambiguous outcomes, reconciliation ownership.
10. **[docs/testing/README.md](docs/testing/README.md)** and **[docs/operations/README.md](docs/operations/README.md)** — negative-test matrix with status, release gates, runbook.
11. **[docs/roadmap/README.md](docs/roadmap/README.md)** — milestone status and what unblocks each.
12. **[src/README.md](src/README.md)**, **[schemas/README.md](schemas/README.md)**, **[tests/README.md](tests/README.md)**, **[examples/README.md](examples/README.md)**, **[deploy/README.md](deploy/README.md)**.

## Implementation gates — no silent promotion

Gate verdicts are owned by [docs/operations/RELEASE_GATES.md](docs/operations/RELEASE_GATES.md). Summary:

| Gate | Required evidence | Status and evidence behind it |
| --- | --- | --- |
| G0 / DOCUMENTATION | Source list; authority map; contracts | **DONE.** Documents updated to the implemented code on 2026-11-13. |
| G1 / PROTOCOL | Pinned SDK lockfile, exact protocol version, real client/transport conformance, auth tests | **PARTIAL.** Done: exact-pinned lockfile; SDK-level contract tests run the real SDK server handler and the official SDK client 2.4.0 in process ([`tests/contracts/`](tests/contracts/)); OAuth denial tests ([`tests/security/auth-denial.test.ts`](tests/security/auth-denial.test.ts)). Not done: no run of an official MCP conformance suite is recorded, no test against any third-party MCP host, none against the Sinera or Dashboard clients. |
| G2 / READ | Correct deployment/block provenance, tenant isolation, negative tests | **PARTIAL.** Chain reader verified against a fake JSON-RPC; pin and ABI fragments re-derived offline from forge artefacts. **Live read: UNVERIFIED** (RPC unreachable from the sandbox). Tenant isolation is proven only against a fake backend. |
| G3 / SIMULATION | Exact action and session preflight; backend approved-job contract verified | **BLOCKED.** MCP side implemented and tested against fakes. Missing: a Sinera backend implementation of Application Adapter API v1 (or an equivalent reviewed contract), a machine scope for ATP, owner approval. |
| G4 / TESTNET WRITE | Owner authorization, approved adapters, signer boundary, durable idempotency, no-bypass proof, ambiguous-send reconciliation, testnet E2E | **BLOCKED.** Missing: owner authorization, the backend route that claims and hands off to the existing signer, signer release evidence, any testnet end-to-end run. No execution has been exercised on a testnet. |
| G5 / TWO PLATFORMS | Dashboard source/API/auth reviewed; tenant/Root isolation; independent integration evidence | **BLOCKED.** Dashboard source now exists but has no job ledger, signer, service API or tenant/Root model to bind to. |
| G6 / PRODUCTION | Security review, deployment attestation, controller separation, secret management, incident runbooks, production test evidence | **BLOCKED.** No independent security review, no deployment, ATP upstream records `controller separation = NOT_ACHIEVED`, runbook is a draft. |

**No claim of production readiness, deployed endpoint, live chain evidence, financial authorization, application backend support or two-platform integration is made by these documents.**

## Repository conventions

- Human-authored and Agent-facing documentation is **English**.
- `MUST`, `MUST NOT`, `SHOULD` identify required/recommended design guards.
- Evidence vocabulary (see [docs/README.md](docs/README.md)): `VERIFIED_SOURCE`, `DESIGN_PROPOSAL`, `UNVERIFIED`, `BLOCKED`, `IMPLEMENTED_TESTED`, `AUTHORIZED_RELEASE`.
- Do not alter `CAEM`, `sinera-app`, `ATP-Dashboard-Client`, ATP contracts or their release controls from this repository without separate authorization.
- No `LICENSE` has been added to this repository. **Do not assume open-source permission or copy CAEM restricted-use materials.**
- Tool schemas in `schemas/tools/` and the files in `examples/` are generated; see [AGENTS.md](AGENTS.md) for how to regenerate them. Never hand-edit them.

## Handoff contract for the next Code Agent

1. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run build` and the schema check described in [AGENTS.md](AGENTS.md); record the numbers.
2. Take the **earliest unblocked milestone** in [IMPLEMENTATION_PLAN.md](docs/roadmap/IMPLEMENTATION_PLAN.md). Today the open work is outside this repository: a live read of the pinned deployment from a network that can reach the RPC (closes the G2 gap), a conformance-suite and third-party-host run (G1), and an application-owned implementation of the adapter API (G3 onward).
3. Add failing negative tests first; keep every execution route disabled until every applicable gate passes.
4. If a required identity, wallet, signer, application API or contract invariant lacks evidence, return `BLOCKED` with the missing artefact, not a new role, bypass, guessed API or inferred approval.
5. Update the affected documents and evidence labels in the same change.

**Current deliverable: implemented and locally tested server; documentation aligned to it; deployment, live evidence and application integration outstanding.**
