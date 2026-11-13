/**
 * Static, public tool metadata. Every string is a compile-time constant: no
 * caller data, no configuration, no upstream text ever enters a title or a
 * description, so `tools/list` is byte-identical for every caller. Tool
 * annotations are UI hints, never enforcement (docs/protocol/TOOL_CATALOG.md).
 */
import type { ToolName } from "../policy/tool-policy.ts";

export const CATALOG_VERSION = "1.0.0";
export const MCP_PROTOCOL_REVISION = "2026-07-28";

export interface ToolAnnotationsSpec {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

export interface ToolCatalogEntry {
  readonly title: string;
  readonly description: string;
  readonly annotations: ToolAnnotationsSpec;
}

const NO_AUTHORITY =
  "Grants no authority: it approves, signs and submits nothing, and its result is an observation, never a permission.";

const READ_ONLY: ToolAnnotationsSpec = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const TOOL_CATALOG = {
  atp_get_atom: {
    title: "Read ATP Atom",
    description:
      "Reads one Atom from the pinned ATP AtomCore at the chain's finalized block and returns its recorded facts with block evidence. The locator must name the pinned chain and AtomCore exactly; any other deployment is refused before any chain call. " +
      NO_AUTHORITY,
    annotations: READ_ONLY,
  },
  atp_get_delegation_session: {
    title: "Read delegation session",
    description:
      "Resolves an application-issued sessionRef through the caller's owning application, which decides whether the caller may see it, then reads that DelegationManager session at the finalized block. Raw on-chain session ids are not accepted because visibility is an application decision. Session facts describe on-chain bounds only. " +
      NO_AUTHORITY,
    annotations: READ_ONLY,
  },
  atp_get_execution_attempt: {
    title: "Read execution attempt",
    description:
      "Returns what the caller's owning application ledger reports about one approved job: action, observation kind and identifiers. Ledger state is not canonical ATP state. " +
      NO_AUTHORITY,
    annotations: READ_ONLY,
  },
  atp_simulate_authorized_action: {
    title: "Simulate authorized action",
    description:
      "Asks the caller's owning application backend to re-check and simulate the exact action of one approved job and returns the simulation observation. A passing simulation does not authorize execution and does not predict on-chain success. Disabled unless the operator enables preflight. " +
      NO_AUTHORITY,
    annotations: READ_ONLY,
  },
  atp_request_authorized_execution: {
    title: "Request authorized execution",
    description:
      "Asks the caller's owning application backend to execute one job it already approved, identified only by jobRef, with a caller replay identifier. The backend re-validates everything and owns idempotency; this server never retries. The result is the ledger observation at request time, never a success claim; an unknown outcome is RECONCILIATION_REQUIRED. Disabled unless the operator enables execution. Accepts no amount, payee, wallet, transaction data or signature, and the OAuth scope is not ATP authority.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  atp_get_execution_result: {
    title: "Read execution result",
    description:
      "Returns the owning application ledger observation for one job and, only when the ledger reports CONFIRMED with an Atom id, an independent AtomCore readback at the finalized block. Ledger CONFIRMED without ATOM_OBSERVED is not canonical proof; SUBMITTED is not finalized; ATP AtomState FINALIZED is distinct from chain finality of the evidence block. " +
      NO_AUTHORITY,
    annotations: READ_ONLY,
  },
} as const satisfies { readonly [K in ToolName]: ToolCatalogEntry };
