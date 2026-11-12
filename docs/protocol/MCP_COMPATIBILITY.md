# Protocol Compatibility Contract

## Selected baseline

- **MCP protocol revision**: `2026-07-28`, as documented by the [official specification](https://modelcontextprotocol.io/specification/2026-07-28) and [official changelog](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx).
- **Official TS SDK**: [v2 `@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk/tree/main/packages/server), with a suitable Node/Express/Fastify/Hono integration package chosen and pinned only after compatibility tests.
- **Transport**: HTTPS Streamable HTTP for remote clients; no HTTP+SSE legacy endpoint unless actual supported-client evidence requires it.
- **State**: 2026 core is stateless, no required protocol-level `initialize` / `initialized` exchange and no `Mcp-Session-Id` authority. Version and capabilities travel per request in normative `_meta` fields. Do not assume a client using the older handshake is compatible with this server. Follow exact SDK current semantics rather than hand-rolling a JSON-RPC parser.

## HTTP requirements

MUST authenticate and authorize **before dispatch**; validate `Origin`, trusted `Host`/proxy chain, HTTP method, body limit/content type, TLS and timeouts; reject unsupported protocol versions; provide authorization metadata required by the selected MCP authorization spec; use only exact upstream destinations configured by the operator. Resource server rejects a bearer token whose audience/resource is not itself. No MCP access token passthrough into a different downstream API.

## Tool surface

Static `tools/list` descriptions are public interface descriptions, **never a permission source**. Each `tools/call` must verify actual authenticated client, subject, tenant, action and current Root binding. Use explicit JSON Schema/Standard Schema-compatible validators; pin hashes and document schema changes. Do not put signing keys, Root session bearer secrets, application `leaseToken`, private access tokens or raw calldata in schemas or model-visible results.

## Host interoperability evidence

Before accepting G1: record SDK exact semver + lockfile hash; run protocol conformance using the officially supported SDK tools; test at least the two required platform MCP clients if they exist, plus one verified independent host; document version negotiation, OAuth discovery/PKCE, tool catalog, structured output/errors, cancellation and timeout semantics. Unsupported older clients should fail with an explicit compatibility result, not an insecure fallback.

## Deployment variation

Cloudflare's [stateless remote MCP guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/) is an implementation reference only. If Workers runtime is selected, verify SDK support, crypto, streaming, body limits, per-request CPU constraints, logging and outbound controls. Never use Workers KV eventual consistency or MCP process RAM as the execution uniqueness authority.