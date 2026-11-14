# Architecture

This directory defines the trust boundaries, not new runtime powers. Read [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md) (includes the implemented request pipeline in code order), [CONTRACTS.md](CONTRACTS.md) (points to the real contracts in `src/core`), and [ADR-0001](ADR-0001-SHARED-SERVER.md). Layers 1-4 below are implemented in this repository; layers 5-7 are owned by the applications and ATP and are not verified here.

## Mandatory layering

1. Transport accepts fixed MCP envelopes.
2. Authentication validates MCP bearer token for **this** resource.
3. Authorization resolves tenant, application, principal and exact tool.
4. Tool dispatcher validates input and calls a selected, reviewed adapter.
5. Application backend resolves approved job and verifies Root/commercial authority.
6. Existing authorized signer independently validates current ATP session and submits only its pinned method.
7. Canonical ATP contracts validate caller, token, value, deadline and state; reconciliation reports proof.

A layer MUST NOT trust another layer's conclusion as a substitute for its own check, and MUST NOT rewrite a higher authority's records. A shared MCP server does not imply a shared tenant database, Root wallet, credential or execution ledger.