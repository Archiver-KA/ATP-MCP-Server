# Platform Integrations

**Purpose:** allow one stable MCP tool catalog to serve two platforms without granting one platform the other's identity, job, signer token, or operational credentials.

- [SINERA_APP.md](SINERA_APP.md): inspected implementation facts (HEAD `84bb13c`), the Application Adapter API v1 as the proposed binding with the proposed ledger-state mapping, and what the Sinera owners must build. Neither the route nor the machine scope exists. This is not a public signer API.
- [DASHBOARD_CLIENT.md](DASHBOARD_CLIENT.md): corrected facts (HEAD `c1608a7`: a developer portal whose server never signs; no job ledger, signer or service API). The integration is blocked because there is no backend contract to bind to.
- [guides/application-adapter-api.md](../guides/application-adapter-api.md): human-readable companion to the OpenAPI proposal for backend owners.

Every adapter must independently prove caller resolution, tenant isolation, approved commercial job access, Root evidence, replay ownership and canonical reconciliation. Do not introduce a cross-platform global Root table or account linking by matching wallet addresses.