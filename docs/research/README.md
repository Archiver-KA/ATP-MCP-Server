# Research Basis

This directory turns the earlier deep-research review into **traceable implementation decisions**. The research compared official MCP TypeScript/Python SDKs, Node and Cloudflare deployment options, stateless versus stateful handling, OAuth/OIDC, tool injection, SSRF, multi-tenancy, idempotency, signed execution and monitoring.

**Outcome (implemented 2026-11-13):** one independently versioned repository; official TypeScript SDK **v2** (exact versions in [SOURCE_REGISTER.md](SOURCE_REGISTER.md)), MCP `2026-07-28`, HTTPS Streamable HTTP in JSON response mode, OAuth-protected resource with a fixed catalog, stateless transport, backend-owned durable execution and application adapters. Hosting is recorded as a Node 22 container ([deploy/DEPLOYMENT.md](../../deploy/DEPLOYMENT.md)); Cloudflare Workers and Python SDK remain unselected alternatives ([OPTIONS.md](OPTIONS.md)).

**Corrections and scope:** Source-derived research descriptions are not runtime certification. SDK/protocol releases were separately checked against official sources. Avoid blindly copying any research example that sends a `sessionToken` or private job lease through a model-facing tool: model inputs should contain only **opaque non-secret job references**; authorization is established server-side and by ATP.

Read [SOURCE_REGISTER.md](SOURCE_REGISTER.md) for authoritative links, exact known snapshots and provenance gaps; [OPTIONS.md](OPTIONS.md) for alternatives and decision criteria. All new findings require a source date and evidence classification.