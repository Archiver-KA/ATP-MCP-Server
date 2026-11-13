# Getting Started

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment. Status: `IMPLEMENTED_TESTED` locally; not deployed; no live chain read has been performed.

Reading order: [Guides index](README.md) → this page → [Tool reference](tool-reference.md) → [Authorization](authorization.md) → [Configuration](configuration.md).

## Prerequisites

| Need | Detail |
| --- | --- |
| Node.js | 22 or newer (`engines` in [`package.json`](../../package.json); the tests ran on v22.23.4) |
| An OAuth 2.1 authorization server | Issues RFC 9068 JWT access tokens signed with an asymmetric algorithm, publishes an https JWKS, and can set the token `aud` to this server's resource URL (RFC 8707). **The server does not issue tokens.** See [Authorization](authorization.md). |
| A chain RPC URL | An https BSC Testnet (chain 97) endpoint. Used read-only: `eth_chainId`, `eth_getBlockByNumber`, `eth_getCode`, `eth_call`. |
| (Optional) an application backend | Needed for five of the six tools. None exists today that implements the [adapter API](application-adapter-api.md); without one those tools answer `BLOCKED_INTEGRATION`. |

## Install, check, build

```bash
npm ci
npm run typecheck
npm test
npm run build
```

## Configure

Copy [`.env.example`](../../.env.example) to `.env` (git-ignored) and set at least the five required values. Every variable is documented in [Configuration](configuration.md).

| Variable | Minimum for a first run |
| --- | --- |
| `ATP_MCP_RESOURCE_URL` | The public URL of the MCP endpoint, for example `https://mcp.example.org/mcp` (http is accepted only for `localhost`) |
| `ATP_MCP_AUTH_ISSUER` | Exact `iss` your authorization server puts in tokens |
| `ATP_MCP_AUTH_JWKS_URL` | https URL of that server's key set |
| `ATP_MCP_RPC_URL` | https chain RPC URL (treat as a secret if it carries a key) |
| `ATP_MCP_LOG_SUBJECT_SALT` | A random secret of 16 or more characters |
| `ATP_MCP_CLIENTS` | JSON registry, for example `{"my-client":{"application":"sinera"}}`. Empty means every token is denied. |

Leave `ATP_MCP_PREFLIGHT_ENABLED_APPS` and `ATP_MCP_EXECUTION_ENABLED_APPS` empty. Leave the backend URL/token pairs unset unless you have a backend that implements the adapter API.

## Run locally

```bash
node --env-file=.env dist/main.js
```

On startup the server prints one redacted `startup_config` line (secrets appear as `[REDACTED]`, the RPC only as its origin) and a `listening` line. An invalid variable stops the process with an error naming the variable, never its value. The default listen address is `127.0.0.1:8080`.

Smoke checks (what was observed on 2026-11-13 with the `.env.example` placeholders):

| Request | Expected answer |
| --- | --- |
| `GET /healthz` | `200 {"status":"ok"}`; no version, no configuration |
| `GET /.well-known/oauth-protected-resource/mcp` with `Host: <allowed host>` | `200` JSON: `resource`, `authorization_servers` (the configured issuer), `scopes_supported` (`atp:read`, `atp:preflight`, `atp:execute`), `bearer_methods_supported: ["header"]`, `resource_name` |
| `POST /mcp` with a JSON content type and no token | `401` with `WWW-Authenticate: Bearer resource_metadata="..."` |

The metadata path has the resource path appended (`/mcp` above). Requests whose `Host` is not in `ATP_MCP_ALLOWED_HOSTS` get `403 HOST_NOT_ALLOWED` before anything else (health excepted), which matters when you test through `curl localhost`: send the allowed `Host` header.

## Connect an MCP client

Any client that speaks MCP `2026-07-28` Streamable HTTP can connect. Older clients that open with the `initialize` handshake are refused (HTTP 400, JSON-RPC error `-32022`, `supported: ["2026-07-28"]`).

The OAuth discovery flow, as implemented by this server:

1. The client POSTs to the MCP endpoint without a token.
2. The server answers `401` and a `WWW-Authenticate: Bearer resource_metadata="<resource>/.well-known/oauth-protected-resource/<path>"` challenge.
3. The client fetches that document (RFC 9728), reads `authorization_servers`, and discovers the authorization server's own metadata there. This server does not host or proxy authorization-server metadata.
4. The client obtains an access token (authorization code with PKCE, resource indicator set to the resource URL, scopes among `atp:read`, `atp:preflight`, `atp:execute`) and sends it as `Authorization: Bearer <token>` on every request. Tokens in the query string are refused.
5. A token whose client is not in `ATP_MCP_CLIENTS` gets `403`; a token with none of the three scopes gets `403 insufficient_scope`.

Steps 3-4 are the authorization server's and client's behaviour; they have **not** been exercised against a real authorization server in this repository.

A TypeScript client using the official SDK, pinned to the protocol revision (shape taken from the test helpers in [`tests/helpers/auth-fixtures.ts`](../../tests/helpers/auth-fixtures.ts), with `@modelcontextprotocol/client` 2.4.0):

```ts
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const client = new Client(
  { name: "my-client", version: "1.0.0" },
  { versionNegotiation: { mode: { pin: "2026-07-28" } } },
);
await client.connect(
  new StreamableHTTPClientTransport(new URL("https://mcp.example.org/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
  }),
);
const { tools } = await client.listTools(); // the same six tools for every caller
```

## First call: `atp_get_atom`

The read needs a reachable RPC and the pinned deployment. The request names the pinned chain and `AtomCore` exactly; any other deployment is refused before a chain call (`UNSUPPORTED_DEPLOYMENT`).

A synthetic example, generated from a real tool call against test fakes ([`examples/benign-canonical-read.json`](../../examples/benign-canonical-read.json)):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "atp_get_atom",
    "arguments": {
      "chainId": 97,
      "atomCore": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      "atomId": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    }
  }
}
```

Its result is `status: "FOUND"` with `atom` facts (state `ACTIVE`, `rootBuyer`, `rootSeller`, ...) and `evidence` (`source: "ATP_CHAIN_READ"`, chain id, deployment id, block number and hash, `finality: "FINALIZED"`, `runtimeVerified: true`).

The addresses in the example are fake, from the test deployment. Against a real server with the real pin you must send the pinned `AtomCore` address of `bsc-testnet-20261008` (`0x5db8ce9604c03cc43a5dc9dc20fb76583ba5a46c`, chain 97, from [`src/adapters/chain/deployment.ts`](../../src/adapters/chain/deployment.ts)); with the example's fake address the answer is the error result `UNSUPPORTED_DEPLOYMENT / ATOM_CORE_NOT_PINNED`. An `atomId` that does not exist returns `status: "NOT_FOUND"` with evidence. Whether a live read succeeds is `UNVERIFIED`: it was never run.

The token for this call needs the `atp:read` scope. Other synthetic scenarios (blocked write, cross-tenant denial, ambiguous execution, confirmed result with chain readback) are in [`examples/`](../../examples/README.md).

## Next

- Every tool, argument and error: [Tool reference](tool-reference.md).
- What to configure on the authorization server: [Authorization](authorization.md).
- Running it for others: [Operations](operations.md).
