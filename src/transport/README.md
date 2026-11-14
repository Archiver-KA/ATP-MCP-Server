# Transport

HTTP envelope helpers in [`http.ts`](http.ts): `hostAllowed`, `checkOrigin`, `readBoundedBody`, `forwardableRequest`, `finalizeResponse`, `rejection`. `IMPLEMENTED_TESTED` locally ([`tests/contracts/http-surface.test.ts`](../../tests/contracts/http-surface.test.ts), [`tests/integration/e2e-node-entry.test.ts`](../../tests/integration/e2e-node-entry.test.ts)).

Target: official TypeScript MCP SDK v2 and spec `2026-07-28`, Streamable HTTP in JSON response mode; no handshake or session is relied on. The guard order and the SDK hand-off live in [`../app.ts`](../app.ts) and are documented in [docs/architecture/SYSTEM_DESIGN.md](../../docs/architecture/SYSTEM_DESIGN.md). Pure functions over web-standard `Request` / `Response`, so the app also runs unchanged under a fetch-native runtime (not configured here).

Rules kept: Host must be exactly `host[:port]` and allow-listed; a present `Origin` must be allow-listed exactly; the body is counted byte by byte against the configured limit; CORS is an exact allow-list and never allows credentials; the bearer, cookies and framing headers are stripped before the SDK; no Root/session authority, signer secrets or generic HTTP proxy here.
