# Deployment

| File | Content |
| --- | --- |
| [`Dockerfile`](Dockerfile) | Multi-stage Node 22 image: build stage compiles TypeScript, runtime stage has production dependencies only, runs as the unprivileged `node` user, listens on `0.0.0.0:8080`, health-checks `/healthz` |
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Deployment **plan**: hosting decision, required environment, secret names, ingress and egress rules, operations |

**No deployment exists.** No hostname, OAuth endpoint, cloud configuration, secret store or running instance is part of this repository, and the image was not built or run as part of this documentation work. The hosting form (a Node container) is a recorded decision, not an assumption from existing Sinera Cloudflare infrastructure; a Worker entry is not provided.

Before using the image: pin the base image by digest; configure the protected resource, issuer and JWKS; fix ingress and the egress allow-list ([guides/operations.md](../docs/guides/operations.md)); inject secrets from a secret manager; complete the [release gates](../docs/operations/RELEASE_GATES.md) and approval. Durable job state stays in the owning backend, never in a Worker KV or process memory. Never commit secrets, Root keys, Privy authorization keys or private caller tokens.
