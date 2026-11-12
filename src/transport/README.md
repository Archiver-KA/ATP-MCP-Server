# Transport Contract

Target official TypeScript MCP SDK v2 and spec `2026-07-28`; HTTPS Streamable HTTP for remote clients. Modern protocol carries version/capabilities per request: do not require the deprecated handshake/session mechanism for this target.

Validate method, content type, body limits, Origin/Host, version and tool dispatch errors. Tool definitions stay stable. No Root/session authority, signer secrets, outbound chain mutation or generic HTTP proxy here. Tests: malformed request, unsupported older client, replay and cancellation. **UNIMPLEMENTED**.