# Deployment Placeholder

No Worker, container, cloud deployment config, OAuth endpoint or CI release exists. Runtime hosting is a decision gate, not an assumption from existing Sinera Cloudflare infrastructure.

Before creating deployment files: lock SDK/runtime dependencies; configure protected resource + issuer/audience; fixed ingress/egress, secrets and logs; current chain/ABI/runtime pin; independent app credentials; operator-owned kill switch; [release gates](../docs/operations/RELEASE_GATES.md) and approval.

Never commit secrets, Root keys, Privy authorization keys or private caller tokens. Durable job state stays in owning backend, not Worker KV or process memory. **NO DEPLOYMENT.**