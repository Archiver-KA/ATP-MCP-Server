# Platform Integrations

**Purpose:** allow one stable MCP tool catalog to serve two platforms without granting one platform the other's identity, job, signer token, or operational credentials.

- [SINERA_APP.md](SINERA_APP.md): reviewed GitHub implementation facts and a candidate adapter contract. This is not a public signer API.
- [DASHBOARD_CLIENT.md](DASHBOARD_CLIENT.md): hard integration blocker until Dashboard code, authentication, Root binding and backend workflow are available.

Every adapter must independently prove caller resolution, tenant isolation, approved commercial job access, Root evidence, replay ownership and canonical reconciliation. Do not introduce a cross-platform global Root table or account linking by matching wallet addresses.