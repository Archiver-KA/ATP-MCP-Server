# Protocol Compatibility Contract

**Status:** `IMPLEMENTED_TESTED` for the items marked so below (local tests, in-process, Node v22.23.4, snapshot 2026-11-13). Host interoperability and conformance-suite evidence are **not** recorded; see "Not verified".

## Selected baseline

| Item | Value | Source |
| --- | --- | --- |
| MCP protocol revision | `2026-07-28` ([specification](https://modelcontextprotocol.io/specification/2026-07-28)) | `MCP_PROTOCOL_REVISION` in [`src/tools/catalog.ts`](../../src/tools/catalog.ts) |
| Server SDK | `@modelcontextprotocol/server` **2.4.0** (exact pin) | [`package.json`](../../package.json), [`package-lock.json`](../../package-lock.json) |
| Node adapter | `@modelcontextprotocol/node` **2.1.2** (exact pin; `toNodeHandler` in [`src/main.ts`](../../src/main.ts)) | same |
| Client SDK (tests only) | `@modelcontextprotocol/client` **2.4.0** (devDependency) | same |
| Other runtime dependencies | `jose` 6.2.17, `viem` 2.57.19, `zod` 4.6.7 | same |
| Toolchain | Node >= 22 (tests ran on v22.23.4), TypeScript 7.0.2, vitest 5.1.0 | same |
| Transport | HTTPS Streamable HTTP, **JSON response mode** (`responseMode: 'json'`); TLS terminates at a reverse proxy | [`src/app.ts`](../../src/app.ts), [deploy/DEPLOYMENT.md](../../deploy/DEPLOYMENT.md) |
| Legacy handshake | **rejected** (`legacy: 'reject'`) | [`src/app.ts`](../../src/app.ts) |
| State | Stateless. A fresh `McpServer` is built per HTTP request ([`src/tools/server.ts`](../../src/tools/server.ts)); no `Mcp-Session-Id` is issued or relied on. | |

## What was verified about SDK behaviour

All items are asserted by committed tests against the real SDK handler and (where noted) the official SDK client 2.4.0, in process. They describe SDK 2.4.0 as pinned; a different SDK version needs a re-run.

| Behaviour | Evidence |
| --- | --- |
| A pre-2026 `initialize` request (`mcp-protocol-version: 2025-11-25`) is answered with HTTP 400, JSON-RPC error `-32022` and `data.supported = ["2026-07-28"]`; no server instance is built and no tool runs. The SDK client in legacy mode fails to connect with "Unsupported protocol version". | [`tests/contracts/http-surface.test.ts`](../../tests/contracts/http-surface.test.ts) |
| The SDK client lists tools through every guard (Host, Origin, content type, body, bearer, rate limit) and the real SDK handler. | same |
| The raw modern `tools/list` body shape equals what the SDK client sends. | same |
| `tools/list` is byte-identical for every caller, scope set and application, and equal to the legacy-era listing. | [`tests/contracts/tools-catalog.test.ts`](../../tests/contracts/tools-catalog.test.ts), [`tests/contracts/tools-modern-era.test.ts`](../../tests/contracts/tools-modern-era.test.ts) |
| Served schemas, titles, descriptions and annotations equal the published catalog; the catalog hash equals `schemas/tools/CATALOG.sha256`. | `tools-catalog.test.ts` |
| For an `isError` tool result the SDK does **not** validate `structuredContent` against the declared success `outputSchema`; the `ERROR` structured content is passed through. This server relies on that and tests it. | `tools-modern-era.test.ts` |
| SDK input validation failure is an `isError` tool result (not a protocol error). The server normalises every issue text to the fixed word `INVALID_INPUT`, so no caller key or value is reflected. | [`tests/contracts/tools-inputs.test.ts`](../../tests/contracts/tools-inputs.test.ts) |
| `maxToolInputElements: 8` is enforced by the SDK before schema validation (the largest real input has three members). | `tools-inputs.test.ts`, [`src/tools/server.ts`](../../src/tools/server.ts) |
| An **unknown tool name** is a JSON-RPC protocol error; the SDK echoes the requested name in its message. This is an SDK behaviour this server does not control (listed as a known limitation in [guides/security-model.md](../guides/security-model.md)). | `tools-modern-era.test.ts` |
| Malformed JSON is answered by the SDK with a 4xx, not a crash. | `http-surface.test.ts` |
| At startup the SDK logs: "responseMode: 'json' drops mid-call notifications. subscriptions/listen streams are always served over SSE regardless". Observed in a manual run on 2026-11-13. This server emits no mid-call notifications and registers `tools.listChanged = false`; behaviour of a client calling `subscriptions/listen` is **not tested**. | manual run; [`src/tools/server.ts`](../../src/tools/server.ts) |

### Where the SDK is deliberately not used

| Concern | Choice | Reason (from source comments) |
| --- | --- | --- |
| Bearer extraction and challenges | Own implementation, [`src/auth/bearer.ts`](../../src/auth/bearer.ts) | The SDK helper `requireBearerAuth` keeps only the first comma-separated `Authorization` value and copies verifier messages into the challenge. Here a duplicated header is a hard deny and challenges carry stable reason codes. |
| Protected-resource metadata | Own builder, [`src/auth/metadata.ts`](../../src/auth/metadata.ts) | The SDK helpers need a full authorization-server metadata document, add `Access-Control-Allow-Origin: *` and cannot advertise `bearer_methods_supported`. The well-known path still uses the SDK's `getOAuthProtectedResourceMetadataUrl`. |
| Host validation | Own, [`src/transport/http.ts`](../../src/transport/http.ts) | Stricter than the SDK's `validateHostHeader`: the header must be exactly `host[:port]`. |
| CORS | Own allow-list; any CORS header produced by the SDK is dropped | Credentials are never allowed cross-origin. |

## HTTP requirements as implemented

Authenticate and authorise **before dispatch**; validate `Origin`, `Host`, method, body limit and content type; reject unsupported protocol versions; serve RFC 9728 metadata; use only operator-configured upstream destinations; reject a bearer token whose audience is not this resource; never pass the inbound token to any downstream. The exact order is in [architecture/SYSTEM_DESIGN.md](../architecture/SYSTEM_DESIGN.md).

## Tool surface

`tools/list` descriptions are static public interface text, never a permission source. Each `tools/call` re-verifies the verified caller, application, exact scope and operator gate. Inputs and outputs are strict schemas published with hashes under [`schemas/tools/`](../../schemas/tools/). No signing key, session bearer secret, `leaseToken` or raw calldata appears in any schema or result (asserted by `tools-catalog.test.ts` forbidden-name scan and the output-safety tests in [`tests/contracts/tools-semantics.test.ts`](../../tests/contracts/tools-semantics.test.ts)).

## Not verified (open items for gate G1)

| Item | Status |
| --- | --- |
| Run of an official MCP conformance suite against a running server | **Not done**; no record exists. |
| Test with any third-party MCP host/client (desktop agents, IDEs) | **Not done.** |
| Test with the Sinera or Dashboard clients | **Not done** (neither contains an MCP client). |
| OAuth discovery with a real authorization server, PKCE, dynamic client registration | **Not done.** Tokens in tests are minted locally with a generated ES256 key. Those flows belong to the authorization server; the server's side (metadata, challenges, JWT checks) is tested. |
| Cancellation and timeout semantics end to end | **Partial:** an already-cancelled request makes zero backend calls and the backend/chain adapters honour `AbortSignal` in tests; no real-client mid-call cancellation test. |
| Cloudflare Workers or other fetch-native runtimes | **Not provided.** The app is web-standard, but crypto, streaming, body limits and egress controls on another runtime are unverified. |

## Deployment variation

Cloudflare's [stateless remote MCP guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/) remains an implementation reference only. Never use KV eventual consistency or process memory as the execution-uniqueness authority; the rate limiter in [`src/runtime/rate-limiter.ts`](../../src/runtime/rate-limiter.ts) is a per-process bounded-work guard and says so.
