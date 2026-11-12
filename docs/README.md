# Documentation Index

**Audience:** implementation Code Agents, integrators, security reviewers and maintainers. **Status:** design documentation, not a deployed server.

| Area | Required reading | Question answered |
| --- | --- | --- |
| [Research](research/README.md) | [Source register](research/SOURCE_REGISTER.md), [Alternatives](research/OPTIONS.md) | What was researched, where is evidence, what is still a design choice? |
| [Architecture](architecture/README.md) | [System design](architecture/SYSTEM_DESIGN.md), [Adapter contracts](architecture/CONTRACTS.md), [ADR-0001](architecture/ADR-0001-SHARED-SERVER.md) | Who owns state and how do two apps share a protocol without sharing credentials? |
| [Protocol](protocol/README.md) | [MCP compatibility](protocol/MCP_COMPATIBILITY.md), [Tool catalog](protocol/TOOL_CATALOG.md) | How are tools, schemas, versions and transport constrained? |
| [Security](security/README.md) | [Threat model](security/THREAT_MODEL.md), [Auth & authority](security/AUTHORITY.md) | What can an Agent do, and what must be rejected? |
| [Domain](domain/README.md) | [ATP 2.4 binding](domain/ATP_BINDING.md), [CAEM](domain/CAEM_BOUNDARY.md) | What is a fact, candidate, delegated action or on-chain lifecycle event? |
| [Integrations](integrations/README.md) | [Sinera](integrations/SINERA_APP.md), [Dashboard](integrations/DASHBOARD_CLIENT.md) | Which APIs actually exist; which are blocked? |
| [Execution](execution/README.md) | [Preflight](execution/PREFLIGHT.md), [Reconciliation](execution/JOB_AND_RECONCILIATION.md) | How does a bounded, idempotent transaction request proceed safely? |
| [Testing](testing/README.md) | [Negative matrix](testing/NEGATIVE_TEST_MATRIX.md) | What evidence proves fail-closed behavior? |
| [Operations](operations/README.md) | [Release](operations/RELEASE_GATES.md), [Incident runbook](operations/INCIDENT_RUNBOOK.md) | When may a tool be enabled, and how is it stopped? |
| [Roadmap](roadmap/README.md) | [Implementation plan](roadmap/IMPLEMENTATION_PLAN.md) | What work can a Code Agent perform next? |

## Evidence-status vocabulary

- `VERIFIED_SOURCE` — inspected exact repository file or external normative spec at a recorded revision; does **not** mean deployed.
- `DESIGN_PROPOSAL` — architecture or contract suggested for future implementation; not an existing interface.
- `UNVERIFIED` — insufficient source, deployment or runtime confirmation.
- `BLOCKED` — precondition not met; no associated effect is allowed.
- `IMPLEMENTED_TESTED` — may be used **only after** committed source, reproducible test evidence and declared environment.
- `AUTHORIZED_RELEASE` — requires separate maintainer/owner approval plus passing release gates; never inferred from tests.

Source links are references and must be rechecked before implementation. Older historical specifications cannot supersede the pinned ATP 2.4.0 runtime contract. No Code Agent should interpret these documents as signing or broadcasting permission.