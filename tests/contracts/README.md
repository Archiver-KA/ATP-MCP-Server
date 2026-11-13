# MCP Contract Tests

Run through the real SDK handler (and the official SDK client 2.4.0) in process. `IMPLEMENTED_TESTED`; not a conformance-suite run and not a third-party host test.

| File | Proves |
| --- | --- |
| [`http-surface.test.ts`](http-surface.test.ts) | Routing, discovery metadata, health, Host/Origin/CORS/content-type/body guards before auth, rate limiting, legacy handshake rejection (`-32022`), failure containment |
| [`tools-catalog.test.ts`](tools-catalog.test.ts) | Exactly six tools; `tools/list` byte-identical for every caller; served = published; committed schemas and `CATALOG.sha256` current; no forbidden names; annotations; "grants no authority" descriptions |
| [`tools-inputs.test.ts`](tools-inputs.test.ts) | Strict inputs, zero downstream calls, normalised issue text, input-element limit |
| [`tools-modern-era.test.ts`](tools-modern-era.test.ts) | The same catalog and results in the 2026-07-28 era; `isError` results under a declared `outputSchema`; unknown tool is a protocol error |
| [`tools-semantics.test.ts`](tools-semantics.test.ts) | Per-tool behaviour, execute-path ambiguity, ledger CONFIRMED vs chain readback, output safety, poisoned data, rate limiting |
| [`tools-examples.test.ts`](tools-examples.test.ts) | `examples/*.json` equal real invocations and validate against the published schemas |
| [`references-single-source.test.ts`](references-single-source.test.ts) | One identifier grammar across tool schemas, OpenAPI and code |
| [`version.test.ts`](version.test.ts) | `SERVER_VERSION` equals `package.json`; `serverInfo` carries it |

Not covered here: per-request metadata variants beyond the SDK's own handling, `subscriptions/listen`, real-client cancellation.
