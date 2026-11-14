# ADR-0001 — Independent Shared MCP Repository

**Status:** ACCEPTED FOR DOCUMENTATION / DESIGN_PROPOSAL; **Date:** 2026-11-12.

## Context

Sinera App implements application-side ATP flows and an internal Agent signer. ATP Dashboard Client is intended for developer integration; when this ADR was written its reviewed GitHub checkout had no source beyond a one-line README (see the 2026-11-13 update below). Both want MCP tools with Root-bounded execution. Copying a signer or embedding MCP directly into one app would create an unreviewed authority dependency for the other.

## Decision

Keep one independent MCP **protocol implementation** repository, with strict separation between its OAuth resource-server boundary, fixed tool contracts and application-specific adapters. Use the official TypeScript v2 SDK targeting MCP `2026-07-28` as the starting technology; hosting and exact package versions remain undecided. Execution attempts and commercial authority remain with the application backend/ATP, never in MCP transport state.

## Consequences

- Tool schema compatibility can be tested once, while platform identity, approved jobs and credentials remain isolated.
- Every new platform adapter requires explicit review; unsupported clients see a deterministic `BLOCKED` response.
- MCP has no direct signer secrets or Root keys. No generalized raw transaction interface.
- Separate versioned API contracts, independent regression suites and deployment gate evidence are required.
- A future operator may choose physically separate MCP deployments using the same reviewed codebase for stronger isolation; this ADR does not assume a shared runtime tenant boundary is automatically safe.

## Reconsider if

Dashboard develops fundamentally different execution trust semantics, operational policy requires separate physical environments, or an MCP SDK/client interoperability test invalidates the selected baseline. Document any revision rather than silently substituting architecture.

## Update 2026-11-13

The decision has been implemented as written: one TypeScript repository, official SDK v2 (`@modelcontextprotocol/server` 2.4.0), MCP `2026-07-28`, a Node container as the recorded hosting form ([deploy/DEPLOYMENT.md](../../deploy/DEPLOYMENT.md); a fetch-native entry could wrap the same app but none is provided), application adapters behind one port (`ApplicationBackend`), and a deterministic `BLOCKED_INTEGRATION` answer for any application without a configured backend. Isolation between the two applications is a server-side client registry plus one backend origin and one service credential per application; it is not a physical separation. A deployment per application using the same image remains possible and is not excluded.

Dashboard facts changed: the repository is now a Next.js developer portal (inspected HEAD `c1608a7`), still without a job ledger, signer or service API, so the "Reconsider if" condition about differing execution trust semantics is **not** triggered; the integration stays blocked for lack of a backend contract. See [DASHBOARD_CLIENT.md](../integrations/DASHBOARD_CLIENT.md).

