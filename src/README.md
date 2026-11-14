# Source

`IMPLEMENTED_TESTED` locally (in-memory fakes); not deployed. TypeScript, ES modules, Node >= 22, imports with explicit `.ts` extensions. Entry point: [`main.ts`](main.ts) (`node dist/main.js` after `npm run build`). Composition of the HTTP surface: [`app.ts`](app.ts). Operator configuration: [`config.ts`](config.ts) (see [docs/guides/configuration.md](../docs/guides/configuration.md)). Server name and version are single-sourced in [`version.ts`](version.ts).

| Directory | Role |
| --- | --- |
| [`core/`](core/README.md) | Authority-free vocabulary, ports (interfaces), error type, reference grammar, rate-limit charge model |
| [`transport/`](transport/README.md) | HTTP envelope helpers: Host, Origin, bounded body, CORS, hardening headers |
| [`auth/`](auth/README.md) | Bearer extraction, JWT validation, protected-resource metadata, caller hand-off |
| [`policy/`](policy/README.md) | Tool-policy table, exact-scope and gate checks, deployment-locator check |
| [`tools/`](tools/README.md) | Six fixed tools, schemas, pipeline, schema publication |
| [`adapters/`](adapters/README.md) | Read-only chain reader; application backend client (adapter API v1) |
| [`runtime/`](runtime/README.md) | Static feature gates; in-process token-bucket rate limiter |
| [`telemetry/`](telemetry/README.md) | Allow-listed audit sink and redaction |

Layering: `core` has no dependency on the other layers; `tools` depends on ports, not on concrete adapters; only `main.ts` wires concrete adapters together and only `config.ts` / `main.ts` touch the environment and process state. Never place private keys, application job authority, signers, or canonical ATP lifecycle state in MCP. Rules for contributors: [AGENTS.md](../AGENTS.md).
