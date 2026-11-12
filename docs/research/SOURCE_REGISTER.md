# Source Register — 2026-11-12

This document inventories **sources**; it does not reproduce proprietary artifacts or claim deployed compatibility.

## Normative MCP / SDK sources

| ID | Source | Evidence / usage |
| --- | --- | --- |
| MCP-01 | [MCP specification 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) and [changelog](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx) | Stateless protocol, no mandatory `initialize` handshake for this version; request-level version metadata. |
| MCP-02 | [TypeScript SDK v2](https://github.com/modelcontextprotocol/typescript-sdk) and [server documentation](https://ts.sdk.modelcontextprotocol.io/v2/) | Official split server/client packages; framework adapters for Node/Express/Fastify/Hono. Exact npm version still unpinned. |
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
| DASH-01 | [ATP Dashboard Client](https://github.com/Archiver-KA/ATP-Dashboard-Client) | `main` had only `README.md` at review. **Authentication, developer tenant, Root, backend and signer contracts UNVERIFIED.** |

## Required evidence before execution

Record an actual release manifest (chain ID, Core and module addresses, ABI and runtime code hashes, config, finalized block/hash), application source SHAs, approved client identity model, Root/Agent binding, final signer API contract, OAuth issuer/audience, verified logs/tests and signed operational release decision. Do **not** invent these values or substitute an exploratory synthetic probe for production tests.

**Source revisions may change.** Re-fetch exact URLs, compare SHA and record differences before implementing an adapter or enabling a tool.