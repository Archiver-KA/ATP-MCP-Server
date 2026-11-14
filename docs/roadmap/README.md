# Implementation Roadmap

[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) lists milestones M0-M7 with their status as of 2026-11-13 (done, partially done, blocked) and what unblocks each. Each stage requires source pins, tests and documented evidence. Do not parallelize a write capability around a blocked integration or security gate.

The remaining work is mostly outside this repository: a live read from a network that reaches the RPC, application-owned implementations of the adapter API, owner authorization, an independent security review and deployment. Production activation is a separate decision.
