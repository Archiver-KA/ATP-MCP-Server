# Runtime

Operator-owned switches and bounded-work guards. `IMPLEMENTED_TESTED` locally ([`tests/integration/backend-runtime.test.ts`](../../tests/integration/backend-runtime.test.ts), [`tests/integration/e2e-rate-limit.test.ts`](../../tests/integration/e2e-rate-limit.test.ts)).

| File | Behaviour |
| --- | --- |
| [`feature-gates.ts`](feature-gates.ts) | Static per-application gates for preflight and execution. Default deny; unknown values are false; the two gates are independent. Neither grants any ATP authority. |
| [`rate-limiter.ts`](rate-limiter.ts) | Per-process token bucket with bounded keys (LRU eviction). A bounded-work guard only: not an authority, not an idempotency mechanism, not shared across replicas, reset by restart. |

Gates change only by restart ([docs/guides/configuration.md](../../docs/guides/configuration.md)).
