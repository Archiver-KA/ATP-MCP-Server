# Architecture Options — Decision Record Input

These are qualitative **design evaluations**, not performance benchmarks. Re-evaluate when exact runtime, operator capabilities and client support are known.

| Option | Advantages | Costs / risks | Proposed disposition |
| --- | --- | --- | --- |
| Official TypeScript SDK v2 / Node HTTP | Closely aligned with Sinera's TypeScript stack; official tooling; framework flexibility | Own hosting/patching/observability; execution still needs a separate backend | **Preferred implementation baseline**, conditional on pinned lockfile and tests |
| TypeScript SDK v2 / Cloudflare Worker | Stateless, scalable HTTP edge and preexisting Cloudflare experience | Runtime compatibility, execution-time and outbound-policy limits must be tested; no in-memory idempotency | **Candidate hosting**, not automatically authorized |
| Python MCP SDK | Official SDK and convenient typed tool definitions | Separate language/toolchain from audited Sinera signer/client; still needs independent integration/auth | Viable if operators explicitly select Python |
| MCP implemented inside Sinera App | Fewer initial deployables | Couples MCP releases and developer tenant access to one app; increased signer-confused-deputy risk | Not chosen |
| Separate MCP codebase + two application adapters | Independent MCP versioning; shared interface, isolated business identities | Requires durable versioned adapter contracts and cross-platform verification | **Chosen repo organization** |
| New generic blockchain signer in MCP | Simple-looking end-to-end demo | Duplicates Root authority and signing controls; breaks upstream single source of truth | **Forbidden** |
| MCP gateway / tool marketplace | Discovery for many MCP services | Extra trust boundary and broad registry surface for two consumers | Deferred; not justified now |
| Stateful MCP session for execution | Potential convenient client tracking | State entanglement and retry ambiguity; not required for 2026 core | Reject for authority; persist durable attempts in owning backend |

## Decision criteria

Evaluate exact protocol interoperability, auth isolation, prevention of privileged token passthrough, correctness of Root delegation, reconciliation, operational ownership, attack surface and maintenance overhead. **Security/correctness are hard gates, not weighted tradeoffs**: a faster option cannot bypass them.

## Final candidate

Use independent `ATP-MCP-Server` as a **stateless tool façade**. It resolves the caller and delegates read/simulation/approved execution to a named, verified application adapter. It never becomes a Root, issuer, signer, commercial policy engine, token custodian or lifecycle writer. Status 2026-11-13: dependency versions are pinned and tested locally ([SOURCE_REGISTER.md](SOURCE_REGISTER.md)); the recorded hosting form is a Node 22 container ([deploy/DEPLOYMENT.md](../../deploy/DEPLOYMENT.md)). The deployment provider and any actual deployment remain `UNVERIFIED`, and the Cloudflare Worker option is untested.