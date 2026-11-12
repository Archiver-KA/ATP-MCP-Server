# ATP MCP Server

**Status:** DOCUMENTATION-ONLY SCAFFOLD · **Execution:** DISABLED / NOT IMPLEMENTED · **Target protocol:** MCP `2026-07-28` · **ATP reference:** 2.4.0 (BSC Testnet chain 97) · **Updated:** 2026-11-12

This repository is the **implementation blueprint** for a single remotely accessible Model Context Protocol (MCP) server serving **Sinera App**, **ATP Dashboard Client**, and explicitly authorized external Agent clients. It is *not* a functioning server, executable wallet, bridge, signing service, authority registry, deployment, or security certification. The source folders currently contain implementation contracts written for a Code Agent; they are not runtime modules.

## Mission

Give Agents a standard MCP interface to inspect ATP facts and—**only after verified, bounded Root delegation and application-level commercial authorization**—request approved ATP actions through trusted execution services. An Agent should be able to use CAEM Skills for semantic planning and MCP tools for deterministic read/preflight/execution workflows **without promoting a Skill's output into authority**.

```text
Sinera App        ATP Dashboard Client       Authorized MCP hosts / Agents
     \                   |                       /
      +------------------+----------------------+
                         | HTTPS / Streamable HTTP
                         v
                  ATP MCP Server
        [OAuth resource server / request authorization]
        [fixed tool definitions / strict input & output schemas]
        [tenant + application + Root + action scope checks]
                         |
             application-specific adapters
                /                     \
       Sinera backend            Dashboard backend
       (known; verify)           (NOT YET VERIFIED)
                \                     /
                 approved execution workflow(s)
                         |
          signer, session / Root revalidation
                         |
         DelegationManager / SessionExecutor / AtomCore
                         |
               receipt / reconciliation
```

**Non-negotiable:** MCP authentication never grants on-chain rights; MCP does not become the signer or the commercial lifecycle writer. The existing Sinera signer is an internal, job-driven Worker: it accepts only `{jobId, leaseToken}` from Sinera's backend and independently rechecks its job. **Do not expose or directly call its private `/attempts` endpoint from MCP**. Reuse only a separately audited, authenticated application service contract; Dashboard integration is blocked until its source and authorization model are inspected.

## Verified inputs versus proposed design

| Input | Grounded snapshot / consequence |
| --- | --- |
| [Sinera App](https://github.com/Archiver-KA/sinera-app) | Contains application services and `services/sinera-agent-signer/`. Its recorded worker flow supports **PAY** (`executeCreate`) and **ACCEPT** (`acceptOriginalWithSession`) under independent checks. Setup, feature flags, operational readiness and deployed state **have not** been verified here. |
| [ATP Dashboard Client](https://github.com/Archiver-KA/ATP-Dashboard-Client) | On review, its `main` tree contained only `README.md`. No developer identity, wallet, backend, order, or signing API may be inferred. |
| [CAEM](https://github.com/Archiver-KA/CAEM) | CAEM IR `0.2`, ATP `2.4.0` local binding; Skills have `authorityEffect = NONE`. Cross-skill static conformance `0.1.0` records 36 fixtures and `baselineStatus = BLOCKED`, `runtimeVerified = false`. |
| ATP | The inspected [ATP 2.4 runtime binding](https://github.com/Archiver-KA/CAEM/blob/main/caem-commercial-shared/runtime/ATP_2_4_RUNTIME_BINDING.md) is an evidence-backed **historical inspection**, not an authorization to transact or proof of the current chain state. |

## Canonical authority map

| Domain | Sole/controlling authority | MCP responsibility |
| --- | --- | --- |
| Atom lifecycle, status, final outcome | ATP `AtomCore` | Read and report with chain/block/finality provenance; never write derived lifecycle directly |
| Escrow funds and settlement | ATP `EscrowVault` / `SettlementEngine` via the bound ATP path | Never calculate a payment as settled merely from a tool result or transaction hash |
| Registered asset inventory | ATP `AssetRegistry` | Distinguish business quantity from registered inventory quantity |
| Delegated action scope | Root-created ATP `DelegationManager` session; contract enforcement | Verify session, actor, action, token, value, time and bounds before requesting execution |
| Application ownership, Order, approved commercial terms, job / idempotency | Owning application's verified backend and ledger | Consume its **approved** adapter, not a new universal job database |
| Commercial semantic candidates | CAEM Skills and their schema-bound output | Read as evidence or candidate only; never elevate to agreement, signature or state |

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

**Action-specific ATP 2.4 authorization:** only `BUY_CREATE_AND_ESCROW`, `SELL_ACCEPT_ORIGINAL`, `SELL_PROPOSE_REVISION`, `BUY_REACCEPT_TERMS` and `BUY_CONFIRM_COMPLETION` are session action bits. Session authority does *not* grant cancel, dispute opening, filing, governance, or arbitration signatures. `BUY_CONFIRM_COMPLETION` requires the protocol's delegated completion mode, not `ROOT_ONLY`. A function existing on-chain is **not** proof an application has implemented its safe execution adapter.

## Read this first — Code Agent sequence

1. **[AGENTS.md](AGENTS.md)** — mandatory coding instructions, source hierarchy, fail-closed rules and stopping conditions.
2. **[docs/README.md](docs/README.md)** — document index and evidence-status vocabulary.
3. **[docs/research/README.md](docs/research/README.md)** — deep-research findings, alternatives and authoritative source links.
4. **[docs/architecture/README.md](docs/architecture/README.md)** — trust boundaries, decisions, interfaces and source-of-truth constraints.
5. **[docs/protocol/README.md](docs/protocol/README.md)** — MCP `2026-07-28`, SDK v2, transport, auth metadata and proposed tool catalog.
6. **[docs/domain/README.md](docs/domain/README.md)** — exact ATP 2.4.0 and CAEM semantics.
7. **[docs/security/README.md](docs/security/README.md)** — tenant isolation, OAuth, delegation, threat model and no-bypass execution.
8. **[docs/integrations/README.md](docs/integrations/README.md)** — verified Sinera integration and **blocked** Dashboard Client integration.
9. **[docs/execution/README.md](docs/execution/README.md)** — durable idempotency, ambiguous sends, preflight and reconciliation.
10. **[docs/testing/README.md](docs/testing/README.md)** and **[docs/operations/README.md](docs/operations/README.md)** — negative-test/release and operational gates.
11. **[docs/roadmap/README.md](docs/roadmap/README.md)** — ordered implementation tasks and evidence required.
12. **[src/README.md](src/README.md)**, **[schemas/README.md](schemas/README.md)**, **[tests/README.md](tests/README.md)** and **[deploy/README.md](deploy/README.md)** — implementation landing zones and acceptance criteria.

## Proposed capability inventory — NOT IMPLEMENTED

Only fixed, exact, versioned tool contracts may become public. The [catalog](docs/protocol/TOOL_CATALOG.md) is a design input, **not** a representation of deployed APIs.

| Capability group | Proposed operations | Release gate |
| --- | --- | --- |
| Canonical reads | `atp_get_atom`, `atp_get_delegation_session`, `atp_get_execution_attempt` | READ gate: authenticated resource + deployment pin + tenant filtering + finalized evidence |
| Safe preparation | `atp_simulate_authorized_action` | PREFLIGHT gate: application-approved immutable job reference; exact session and compiled action checked |
| Bounded execution | `atp_request_authorized_execution` | EXECUTION gate: dedicated application adapter contract + durable single-writer job claim + signer preflight + kill switch + receipt reconciliation |
| Reconciliation | `atp_get_execution_result` | EVIDENCE gate: observed finality separated from submission/ambiguous states |

No generic raw transaction submission, key import/export, arbitrary contract calls, URL fetch, broad wallet signing, privilege management or administrative ATP action tools.

## Protocol and proposed technical baseline

- **MCP protocol:** [2026-07-28 release](https://modelcontextprotocol.io/specification/2026-07-28) (stateless core; protocol version per request), verified against official changelog; do not implement obsolete mandatory `initialize` flow for this target.
- **SDK:** official [TypeScript SDK v2](https://github.com/modelcontextprotocol/typescript-sdk) using `@modelcontextprotocol/server`; optional documented Node/Hono middleware. Exact package versions must be selected, locked and tested **before implementation**; there is no `package.json` in this scaffold.
- **Remote transport:** HTTPS **Streamable HTTP**. No legacy HTTP+SSE endpoint by default; only add compatibility from measured client requirements.
- **Authorization:** MCP server is an OAuth protected resource; enforce issuer, audience/resource, expiry, client and tool scope. No inbound token passthrough to application APIs.
- **Hosting:** stateless front end in a compatible TS runtime; Cloudflare Worker is a candidate, **not a committed production environment**. Any durable execution state belongs to the application job ledger, not an ephemeral Worker or in-memory MCP session.
- **Security:** request input and *downstream output* validation, strict outbound destinations, Origin/Host validation where applicable, explicit tenant/root resolution, tool-definition integrity, rate limits, logging redaction and negative tests.

Official references: [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28), [MCP TypeScript v2](https://ts.sdk.modelcontextprotocol.io/v2/), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [MCP security](https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices), [OWASP MCP Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html), [Cloudflare remote MCP guidance](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/).

## Implementation gates — no silent promotion

| Gate | Required evidence | Status |
| --- | --- | --- |
| G0 / DOCUMENTATION | Source list; authority map; minimal contract and directory scaffold | **SCAFFOLD ONLY** |
| G1 / PROTOCOL | Pinned SDK lockfile, exact protocol version, real client/transport conformance, auth tests | NOT IMPLEMENTED |
| G2 / READ | Correct deployment/block provenance, tenant isolation and negative tests | NOT IMPLEMENTED |
| G3 / SIMULATION | Exact action and session preflight; backend approved job contract verified | BLOCKED PENDING INTEGRATION |
| G4 / TESTNET WRITE | Explicit owner authorization, approved application adapters, signer boundary, durable idempotency, no-bypass proof, ambiguous-send reconciliation | BLOCKED |
| G5 / TWO PLATFORMS | Dashboard source/API/auth reviewed; tenant/root isolation; independent integration evidence | BLOCKED (Dashboard source absent) |
| G6 / PRODUCTION | Security review, deployment attestation, controller separation, secret management, incident runbooks, production test evidence | BLOCKED |

**No claim of test pass, production readiness, deployed endpoint, runtime compatibility, financial authorization or two-platform integration is made by these documents.**

## Repository conventions

- Human-authored and Agent-facing documentation is **English**.
- `MUST`, `MUST NOT`, `SHOULD` identify required/recommended design guards; they do not claim existing implementation.
- Use `VERIFIED_SOURCE`, `DESIGN_PROPOSAL`, `UNVERIFIED`, `BLOCKED`, `IMPLEMENTED_TESTED` precisely, with source revision and evidence.
- Do not alter `CAEM`, `sinera-app`, `ATP-Dashboard-Client`, ATP contracts or their release controls from this repository without separate authorization.
- No `LICENSE` has been added to this repository. **Do not assume open-source permission or copy CAEM restricted-use materials.** Link to upstream sources instead.

## Handoff contract for the next Code Agent

Implement only the **earliest ungated milestone** in [IMPLEMENTATION_PLAN.md](docs/roadmap/IMPLEMENTATION_PLAN.md), record source SHA/version, add failing negative tests first and keep all execution routes disabled until every applicable gate passes. If a required identity, wallet, signer, application API or contract invariant lacks evidence, return `BLOCKED` with the missing artifact—not a new role, bypass, guessed API or inferred approval.

**Current deliverable: documentation scaffold only.**