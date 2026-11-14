# Automation Policy

One workflow exists: [`workflows/ci.yml`](workflows/ci.yml), static verification only (see [workflows/README.md](workflows/README.md)). There is no CD, no deployment job, no signing and no secrets in CI. Passing CI is not ATP transaction permission or production approval. Deployment must never trigger signing from unreviewed pull requests.

Not yet automated: MCP conformance-suite run, supply-chain and secret scanning, dependency audit, Docker image build. Add them deliberately, with pinned actions.
