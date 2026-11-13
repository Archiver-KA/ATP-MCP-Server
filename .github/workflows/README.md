# Workflows

[`ci.yml`](ci.yml) runs on pull requests and pushes to `main` with read-only permissions: `npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run schemas:check`, `npm run build` on Node 22. No secrets, no network beyond the npm registry, no deployment, no signing.

Actions are referenced by major version; the operator should pin each to a full commit SHA before relying on the workflow. The workflow has not been observed running on GitHub by the maintainers of these documents; it mirrors the local commands in [AGENTS.md](../../AGENTS.md).

Release jobs, if ever added, require operator review for any testnet/mainnet signing, artifact hashes and protected credentials. Do not set transaction flags or use wallets in standard PR CI.
