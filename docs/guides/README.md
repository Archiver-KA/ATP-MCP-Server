# ATP MCP Server

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Release status is owned only by the release gates ([`../operations/RELEASE_GATES.md`](../operations/RELEASE_GATES.md) for this server). Nothing in these pages authorizes a signature, a transaction or a deployment.

Status of what these pages describe, as of **2026-11-13**: the server is implemented and tested locally against in-memory fakes (`IMPLEMENTED_TESTED`). It is **not deployed**, has **never read a live chain**, has had **no independent security review**, and no application backend implements the adapter API it needs for six-tool operation. Execution is gated OFF by default.

## What the ATP MCP Server is

A single remotely accessible [Model Context Protocol](https://modelcontextprotocol.io/specification/2026-07-28) (revision `2026-07-28`) server. It gives an Agent six fixed tools:

- read an ATP 2.4.0 Atom from the pinned deployment at the chain's finalized block, with evidence;
- read a delegation session through an application-issued reference;
- observe, simulate and request execution of a job that **the owning application has already approved**, and read its result with an independent chain readback.

It is an OAuth 2.1 resource server: a client presents an access token issued by an authorization server the operator trusts. The token selects an application (`sinera` or `dashboard`) only through a server-side client registry. Authorization is a front-end permission; it is never an ATP permission.

What it is not: a wallet, a signer, a bridge, an authority registry, a job database or a lifecycle writer. It holds no private key, never sees a signer lease, never forwards the caller's token to a backend and offers no raw-transaction, signing or URL-fetch tool.

```text
MCP client / Agent --HTTPS--> ATP MCP Server --read-only RPC--> chain (finalized block)
                                    |
                                    +--service credential--> owning application backend (adapter API v1)
                                                              signer, ledger and reconciliation stay there
```

## Reading order

| # | Page | Read it if you are |
| --- | --- | --- |
| 1 | [Getting started](getting-started.md) | trying the server locally or writing a first client |
| 2 | [Tool reference](tool-reference.md) | building an Agent or host that calls the tools |
| 3 | [Authorization](authorization.md) | running an authorization server or registering a client |
| 4 | [Configuration](configuration.md) | deploying or operating the server |
| 5 | [Application adapter API](application-adapter-api.md) | an application backend owner (Sinera, Dashboard) |
| 6 | [Operations](operations.md) | on call for the server |
| 7 | [Security model](security-model.md) | reviewing the trust boundaries and residual risks |
| 8 | [Protocol-docs import note](PROTOCOL_DOCS_IMPORT.md) | maintainer of ATP Protocol Docs |

## Evidence vocabulary

| Label | Meaning here |
| --- | --- |
| `IMPLEMENTED_TESTED` | Committed source plus reproducible local tests against in-memory fakes, in the stated environment. Not deployed, not live-verified. |
| `VERIFIED_SOURCE` | An exact repository file or specification was inspected at a recorded revision. |
| `DESIGN_PROPOSAL` | A contract suggested for implementation by someone else; no application implements it. |
| `UNVERIFIED` | No source, deployment or runtime confirmation (for example any live chain read). |
| `BLOCKED` | A precondition is missing; no associated effect is allowed. |
| `AUTHORIZED_RELEASE` | Separate owner approval plus passing gates. Not claimed for anything. |

## Where the facts live

| Topic | Source of truth |
| --- | --- |
| Tool names, scopes, risk classes | [`src/policy/tool-policy.ts`](../../src/policy/tool-policy.ts) |
| Tool schemas and hashes | [`schemas/tools/`](../../schemas/tools/) (generated) |
| Environment variables | [`src/config.ts`](../../src/config.ts), [`.env.example`](../../.env.example) |
| Adapter API | [`schemas/application-adapter-api-v1.openapi.json`](../../schemas/application-adapter-api-v1.openapi.json) |
| Release status | [`../operations/RELEASE_GATES.md`](../operations/RELEASE_GATES.md) |
