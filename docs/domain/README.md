# ATP and CAEM Domain Contracts

Read [ATP_BINDING.md](ATP_BINDING.md) for action-specific ATP 2.4 runtime invariants and [CAEM_BOUNDARY.md](CAEM_BOUNDARY.md) for candidate-only Skill semantics. The primary normative sources are linked; this repository does **not** fork or rewrite their specifications.

Never infer semantics of a new deployment from a familiar contract name, ABI shape, JSON fixture or an older ATP version. Each runtime claim must include a verified pin and observation block. No on-chain action is justified by CAEM conformance status alone.

The pinned deployment, its offline provenance, the per-read verification steps and the enum ordinals / action-bit values the code uses are in [ATP_BINDING.md](ATP_BINDING.md). The pin has never been compared with the live chain (`UNVERIFIED`).
