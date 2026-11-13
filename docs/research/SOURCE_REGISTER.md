# Source Register — 2026-11-12 (updated 2026-11-13)

This document inventories **sources**; it does not reproduce proprietary artifacts or claim deployed compatibility.

## Normative MCP / SDK sources

| ID | Source | Evidence / usage |
| --- | --- | --- |
| MCP-01 | [MCP specification 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) and [changelog](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx) | Stateless protocol, no mandatory `initialize` handshake for this version; request-level version metadata. |
| MCP-02 | [TypeScript SDK v2](https://github.com/modelcontextprotocol/typescript-sdk) and [server documentation](https://ts.sdk.modelcontextprotocol.io/v2/) | Official split server/client packages; framework adapters for Node/Express/Fastify/Hono. Exact versions are now pinned; see "Pinned SDK and dependency versions" below. |
| MCP-03 | [MCP authorization 2026-07-28](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/authorization/index.mdx) | HTTP OAuth protected resource, audience/resource validation and independent downstream credentials. |
| MCP-04 | [MCP security best practices](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/docs/2026-07-28/tutorials/security/security_best_practices.mdx) | Token passthrough, confused deputy, SSRF and authorization checks. |
| SEC-01 | [OWASP MCP Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html) | Threat model, tool poisoning, prompt injection and least privilege. |
| HOST-01 | [Cloudflare remote MCP guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/) | Reference stateless Worker option; not selected deployment. |
| ALT-01 | [Official Python MCP SDK](https://github.com/modelcontextprotocol/python-sdk) | Viable alternative; not selected baseline. |

## Sinera / ATP / CAEM repository evidence

| ID | Source | Recorded observation and boundary |
| --- | --- | --- |
| SIN-01 | [Sinera agent signer README](https://github.com/Archiver-KA/sinera-app/blob/main/services/sinera-agent-signer/README.md) | Internal Worker, PAY and ACCEPT, verification before send, kill switches, Privy policy, audit and known limits. Git blob inspected: `a2a3a53467d6ebc530e6102ee0f3a1b5ea586967`. |
| SIN-02 | [Signer HTTP handler](https://github.com/Archiver-KA/sinera-app/blob/main/services/sinera-agent-signer/src/index.ts) and [application client](https://github.com/Archiver-KA/sinera-app/blob/main/supabase/functions/server/sinera-agent-signer-client.ts) | Internal `POST /attempts` `{jobId,leaseToken}`, caller token and independent Worker job read. **Not a public MCP API.** |
| SIN-03 | [Sinera state machine](https://github.com/Archiver-KA/sinera-app/blob/main/docs/specs/SNR-05-atp-state-machine-transition-spec.md) | `AtomCore` is sole lifecycle writer; historical generic spec includes explicit deployed-interface gate. |
| SIN-04 | [Agent signer security review 2026-11-03](https://github.com/Archiver-KA/sinera-app/blob/main/docs/backend/security/AGENT_SESSION_SIGNER_REVIEW_20261103.md) | Historical `NO-GO` snapshot; do not assume open/closed status without updated release evidence. |
| ATP-01 | [CAEM-to-ATP 2.4 runtime binding](https://github.com/Archiver-KA/CAEM/blob/main/caem-commercial-shared/runtime/ATP_2_4_RUNTIME_BINDING.md) | Historical verified chain 97 deployment inspection, action scopes, state/deadlines and controller separation observation. Blob reviewed: `98679f36bc8bffa33ab31d8add471477c5a5b6ed`. |
| CAEM-01 | [CAEM README](https://github.com/Archiver-KA/CAEM/blob/main/README.md), [Atomizer Skill](https://github.com/Archiver-KA/CAEM/blob/main/caem-atomizer/SKILL.md) | Candidate-only semantics, IR 0.2, `authorityEffect=NONE`. |
| CAEM-02 | [Cross-skill conformance manifest](https://github.com/Archiver-KA/CAEM/blob/main/caem-cross-skill-conformance/manifest.json) | `0.1.0`, 36 static fixtures, `BLOCKED`, `runtimeVerified=false`. |
| DASH-01 | [ATP Dashboard Client](https://github.com/Archiver-KA/ATP-Dashboard-Client) | **Historical (2026-11-12):** `main` had only `README.md`. **Superseded by DASH-02.** |

## Revisions inspected locally on 2026-11-13 (read-only checkouts)

| ID | Source | Revision | Observation relied on |
| --- | --- | --- | --- |
| SIN-05 | sinera-app (`/home/user/sinera-app`) | HEAD `84bb13c` | Signer Worker exposes only `POST /attempts {jobId, leaseToken}` to its own backend; PAY (`executeCreate`) and ACCEPT (`acceptOriginalWithSession`); user auth is Privy; **no** service-to-service route to read jobs/attempts, simulate or request execution; no machine scope for ATP. Ledger tables `application_agent_execution_jobs` / `application_agent_execution_attempts` from migrations `20261103160000`, `20261104100000`, `20261105100000`. |
| DASH-02 | atp-dashboard-client (`/home/user/atp-dashboard-client`) | HEAD `c1608a7` | Next.js developer portal, 400 tracked files; server never signs or broadcasts; `/api/atp/*` same-origin, unauthenticated, draft-preparing; no job ledger, signer, service API or MCP reference. Deployment record `src/lib/atp/chain/deployment-record.ts` (sha256 in `PROVENANCE`) agrees with this server's pin. |
| ATP-02 | atp-protocol-docs (`/home/user/atp-protocol-docs`) | HEAD `a6b9b03` | Normative `docs/ATP_PROTOCOL_SPECIFICATION.md` (enum ordinals section 3, action bits section 11); deployment `deployments/bsc-testnet-20261008/` (manifest, `active-deployment-verification-v3.json`), chain 97; ABIs are forge outputs under `local-validation/cache-reuse/out/`; no MCP section. Per-file sha256 values are recorded in `PROVENANCE` in [`src/adapters/chain/deployment.ts`](../../src/adapters/chain/deployment.ts). Release verdict is owned by that repository's `docs/ATP_RELEASE_SECURITY_GATES.md`. |
| CHAIN-01 | BSC testnet RPC | not reachable | The sandbox proxy blocked every BSC testnet RPC. **No live chain read has been performed**; the reader is verified only against a fake JSON-RPC and an offline runtime-hash reconstruction (`tests/integration/chain-abi-provenance.test.ts`). |

## Pinned SDK and dependency versions (2026-11-13)

From [`package.json`](../../package.json) and [`package-lock.json`](../../package-lock.json), all exact-pinned:

| Package | Version | Use |
| --- | --- | --- |
| `@modelcontextprotocol/server` | 2.4.0 | MCP server SDK (runtime) |
| `@modelcontextprotocol/node` | 2.1.2 | Node HTTP adapter (runtime) |
| `jose` | 6.2.17 | JWT / JWKS verification (runtime) |
| `viem` | 2.57.19 | ABI encoding/decoding, HTTP transport for the read-only chain reader (runtime) |
| `zod` | 4.6.7 | Schemas (runtime) |
| `@modelcontextprotocol/client` | 2.4.0 | SDK client used only by tests (dev) |
| `typescript` | 7.0.2 | Type checking and build (dev) |
| `vitest` | 5.1.0 | Test runner (dev) |
| `@types/node` | 22.20.5 | Types (dev) |

Node >= 22 (`engines`); tests ran on v22.23.4; the container base image tag in [`deploy/Dockerfile`](../../deploy/Dockerfile) is `node:22.23.4-bookworm-slim` (to be pinned by digest before release).

## Required evidence before execution

Record an actual release manifest (chain ID, Core and module addresses, ABI and runtime code hashes, config, finalized block/hash), application source SHAs, approved client identity model, Root/Agent binding, final signer API contract, OAuth issuer/audience, verified logs/tests and signed operational release decision. Do **not** invent these values or substitute an exploratory synthetic probe for production tests.

**Source revisions may change.** Re-fetch exact URLs, compare SHA and record differences before implementing an adapter or enabling a tool.