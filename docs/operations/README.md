# Operations

Start with [RELEASE_GATES.md](RELEASE_GATES.md) (per-gate status and operator checklist), then [INCIDENT_RUNBOOK.md](INCIDENT_RUNBOOK.md) (draft; real levers listed). Operator-facing procedures: [guides/operations.md](../guides/operations.md), [guides/configuration.md](../guides/configuration.md), [deploy/DEPLOYMENT.md](../../deploy/DEPLOYMENT.md).

A Dockerfile and a deployment plan exist ([deploy/](../../deploy/README.md)); **no deployment, registered OAuth domain, privileged credential or running infrastructure exists**. Deployment must not begin until the operator selects the host, fixes the resource-server configuration and approves the security and execution plan. Signer flags, Root revocations and ATP governance are not controlled by MCP.
