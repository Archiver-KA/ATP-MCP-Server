# Security Boundary

Read [THREAT_MODEL.md](THREAT_MODEL.md) and [AUTHORITY.md](AUTHORITY.md) before implementing **any** tool. Treat MCP tools as adversarially driven, even when the caller is authenticated.

Hard gates: audience-bound OAuth tokens; independently resolved tenant/app/Root; no privileged downstream token passthrough; no arbitrary URLs or signing; separate signer secrets; exact ATP session authorization; durable idempotent execution; no insecure retry; audited kill switch and complete negative tests.

**Do not turn Root-delegated ATP rights into a new MCP administrative role.** Session authority remains governed by ATP; commercial-job approval remains in the owning application.