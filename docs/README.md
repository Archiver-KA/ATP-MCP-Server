# Documentation Index

**Audience:** implementation Code Agents, integrators, application backend owners, operators and security reviewers. **Status:** documentation of an implemented, locally tested, **not deployed** server (updated 2026-11-13). Design-only parts are labelled `DESIGN_PROPOSAL`.

| Area | Required reading | Question answered |
| --- | --- | --- |
| [Guides](guides/README.md) | [Getting started](guides/getting-started.md), [Tool reference](guides/tool-reference.md), [Authorization](guides/authorization.md), [Configuration](guides/configuration.md), [Application adapter API](guides/application-adapter-api.md), [Operations](guides/operations.md), [Security model](guides/security-model.md), [Protocol-docs import note](guides/PROTOCOL_DOCS_IMPORT.md) | How do I run, configure, call, integrate and review the server? |
| [Research](research/README.md) | [Source register](research/SOURCE_REGISTER.md), [Alternatives](research/OPTIONS.md) | What was researched, where is evidence, what is still a design choice? |
| [Architecture](architecture/README.md) | [System design and request pipeline](architecture/SYSTEM_DESIGN.md), [Contracts](architecture/CONTRACTS.md), [ADR-0001](architecture/ADR-0001-SHARED-SERVER.md) | Who owns state, in what order are requests checked, and how do two apps share a protocol without sharing credentials? |
| [Protocol](protocol/README.md) | [MCP compatibility](protocol/MCP_COMPATIBILITY.md), [Tool catalog](protocol/TOOL_CATALOG.md) | Which SDK and protocol behaviour was verified, and what exactly do the tools accept and return? |
| [Security](security/README.md) | [Threat model](security/THREAT_MODEL.md), [Auth & authority](security/AUTHORITY.md) | What can an Agent do, what is rejected, and which test proves it? |
| [Domain](domain/README.md) | [ATP 2.4 binding](domain/ATP_BINDING.md), [CAEM](domain/CAEM_BOUNDARY.md) | What is a fact, candidate, delegated action or on-chain lifecycle event? |
| [Integrations](integrations/README.md) | [Sinera](integrations/SINERA_APP.md), [Dashboard](integrations/DASHBOARD_CLIENT.md) | Which APIs actually exist, what must each owner build, which parts are blocked? |
| [Execution](execution/README.md) | [Preflight](execution/PREFLIGHT.md), [Reconciliation](execution/JOB_AND_RECONCILIATION.md) | How does a bounded, idempotent transaction request proceed safely? |
| [Testing](testing/README.md) | [Negative matrix](testing/NEGATIVE_TEST_MATRIX.md) | What evidence proves fail-closed behavior, and what cannot be proven inside MCP? |
| [Operations](operations/README.md) | [Release](operations/RELEASE_GATES.md), [Incident runbook](operations/INCIDENT_RUNBOOK.md) | When may a tool be enabled, and how is it stopped? |
| [Roadmap](roadmap/README.md) | [Implementation plan](roadmap/IMPLEMENTATION_PLAN.md) | Which milestones are done, partial or blocked, and what unblocks each? |

## Evidence-status vocabulary

- `VERIFIED_SOURCE` — inspected exact repository file or external normative spec at a recorded revision; does **not** mean deployed.
- `DESIGN_PROPOSAL` — architecture or contract suggested for future implementation; not an existing interface.
- `UNVERIFIED` — insufficient source, deployment or runtime confirmation.
- `BLOCKED` — precondition not met; no associated effect is allowed.
- `IMPLEMENTED_TESTED` — committed source plus reproducible test evidence in a declared environment. In this repository it means local tests against in-memory fakes (fake JSON-RPC, fake application backend, locally minted tokens); it never means deployed, live-verified or release-approved.
- `AUTHORIZED_RELEASE` — requires separate maintainer/owner approval plus passing release gates; never inferred from tests.

Source links are references and must be rechecked before implementation. Older historical specifications cannot supersede the pinned ATP 2.4.0 runtime contract. No Code Agent should interpret these documents as signing or broadcasting permission.