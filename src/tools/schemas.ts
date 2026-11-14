/**
 * Strict, versioned input/output schemas for the fixed ATP MCP tool catalog.
 *
 * - Inputs are `z.strictObject` with bounded, anchored patterns. No field can
 *   select application, tenant, Root, wallet, action, amount, URL or a raw
 *   on-chain session id.
 * - Outputs are strict too: an adapter value with an unknown key fails output
 *   validation and the call fails closed (it is never stripped and passed on).
 * - Every string here is a static constant. No caller or upstream text is ever
 *   interpolated into a schema or description.
 *
 * This module imports only zod and src/core so that
 * `node --experimental-strip-types scripts/generate-schemas.ts` can load it.
 */
import * as z from "zod";
import { ERROR_CATEGORIES, REASON_CODE_PATTERN } from "../core/errors.ts";
import {
  ATOM_STATES,
  COMPLETION_MODES,
  DELEGATION_LIFETIMES,
  DISPUTE_OPENING_MODES,
  FINALIZATION_ROUTES,
  JOB_ACTIONS,
  JOB_OBSERVATION_KINDS,
  TERMINAL_OUTCOMES,
} from "../core/types.ts";
import type { SessionAction } from "../core/types.ts";
import type { ToolName } from "../policy/tool-policy.ts";
import {
  ADDRESS_PATTERN,
  CORRELATION_ID_PATTERN,
  HEX32_PATTERN,
  JOB_REF_PATTERN,
  MAX_REF_LENGTH,
  PREFLIGHT_CHECK_NAME_PATTERN,
  REQUEST_ID_PATTERN,
  SESSION_REF_PATTERN,
  UPSTREAM_CODE_PATTERN,
} from "../core/references.ts";

// ------------------------------------------------------------------ patterns
// Identifier grammar comes from src/core/references.ts, the single source shared
// with the backend adapter and the Application Adapter API OpenAPI document.
export {
  ADDRESS_PATTERN,
  CORRELATION_ID_PATTERN,
  HEX32_PATTERN,
  JOB_REF_PATTERN,
  MAX_REF_LENGTH,
  PREFLIGHT_CHECK_NAME_PATTERN,
  REQUEST_ID_PATTERN,
  SESSION_REF_PATTERN,
  UPSTREAM_CODE_PATTERN,
} from "../core/references.ts";

/** uint256 in base units as a canonical decimal string (no sign, no leading zeros, no fraction). */
export const UINT_PATTERN = /^(0|[1-9][0-9]{0,77})$/;
/** Short identifier (deployment id). */
export const IDENT_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
export const SEMVER_PATTERN = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}$/;

export const MAX_PREFLIGHT_CHECKS = 64;

// --------------------------------------------------------------- primitives

const jobRef = (description: string) =>
  z.string().min(1).max(MAX_REF_LENGTH).regex(JOB_REF_PATTERN).describe(description);
const sessionRef = (description: string) =>
  z.string().min(1).max(MAX_REF_LENGTH).regex(SESSION_REF_PATTERN).describe(description);
const requestId = () => z.string().min(8).max(MAX_REF_LENGTH).regex(REQUEST_ID_PATTERN);
const hex32 = () => z.string().length(66).regex(HEX32_PATTERN);
const address = () => z.string().length(42).regex(ADDRESS_PATTERN);
const uint = () => z.string().min(1).max(78).regex(UINT_PATTERN);
const upstreamCode = () => z.string().min(3).max(64).regex(UPSTREAM_CODE_PATTERN);
const chainId = () => z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const rfc3339 = () => z.iso.datetime({ offset: true });

/** ATP 2.4.0 §11 action names, as a tuple for z.enum. Exhaustive against SessionAction (type check below). */
export const SESSION_ACTION_NAMES = [
  "BUY_CREATE_AND_ESCROW",
  "SELL_ACCEPT_ORIGINAL",
  "SELL_PROPOSE_REVISION",
  "BUY_REACCEPT_TERMS",
  "BUY_CONFIRM_COMPLETION",
] as const satisfies readonly SessionAction[];
type MissingSessionAction = Exclude<SessionAction, (typeof SESSION_ACTION_NAMES)[number]>;
const sessionActionNamesExhaustive: [MissingSessionAction] extends [never] ? true : never = true;
void sessionActionNamesExhaustive;

// ------------------------------------------------------------------- inputs

export const getAtomInput = z.strictObject({
  chainId: chainId().describe("Chain id of the pinned ATP deployment."),
  atomCore: address().describe("Lowercase hex address of the pinned ATP AtomCore."),
  atomId: hex32().describe("Lowercase 32-byte hex Atom id."),
});

export const getDelegationSessionInput = z.strictObject({
  sessionRef: sessionRef("Opaque session reference issued by the caller's owning application."),
});

export const jobRefInput = z.strictObject({
  jobRef: jobRef("Opaque reference to a job approved by the caller's owning application."),
});

export const requestExecutionInput = z.strictObject({
  jobRef: jobRef("Opaque reference to a job approved by the caller's owning application."),
  requestId: requestId().describe(
      "Caller-generated replay identifier for this MCP request. It is not an idempotency guarantee; the owning application ledger owns uniqueness.",
    ),
});

// ------------------------------------------------------------ shared outputs

export const chainEvidenceSchema = z
  .strictObject({
    source: z.literal("ATP_CHAIN_READ"),
    chainId: chainId(),
    deploymentId: z.string().regex(IDENT_PATTERN),
    protocolVersion: z.string().regex(SEMVER_PATTERN),
    configId: hex32(),
    blockNumber: uint(),
    blockHash: hex32(),
    blockTimestamp: uint(),
    finality: z
      .literal("FINALIZED")
      .describe(
        "Chain-consensus finality of the evidence block (read pinned to the RPC finalized block by hash). Distinct from the ATP AtomState FINALIZED.",
      ),
    runtimeVerified: z.literal(true),
  })
  .describe("Provenance of a canonical chain read.");

export const atomFactsSchema = z.strictObject({
  atomId: hex32(),
  state: z
    .enum(ATOM_STATES)
    .describe("ATP AtomState recorded by AtomCore. FINALIZED here is the ATP lifecycle state, not chain finality."),
  terminalOutcome: z.enum(TERMINAL_OUTCOMES),
  configId: hex32(),
  completionMode: z.enum(COMPLETION_MODES),
  rootBuyer: address(),
  rootSeller: address(),
  objectRef: hex32(),
  assetId: hex32().describe("bytes32 asset identifier, verbatim from AtomCore."),
  quantity: uint(),
  disputeOpeningMode: z.enum(DISPUTE_OPENING_MODES),
  disputeOpened: z.boolean(),
  finalized: z.boolean(),
  finalizationRoute: z.enum(FINALIZATION_ROUTES),
  finalizedBy: address().nullable(),
  finalizedAt: uint().nullable(),
  sellerShareBps: z.int().min(0).max(10_000).nullable(),
});

export const sessionFactsSchema = z.strictObject({
  sessionId: hex32(),
  root: address(),
  delegate: address(),
  configId: hex32(),
  settlementToken: address(),
  actionMask: uint(),
  actions: z.array(z.enum(SESSION_ACTION_NAMES)).max(SESSION_ACTION_NAMES.length),
  completionModeMask: z.int().min(0).max(7),
  lifetime: z.enum(DELEGATION_LIFETIMES),
  validUntil: uint(),
  active: z.boolean(),
  sessionEpoch: uint(),
  rootEpoch: uint(),
  epochCurrent: z.boolean(),
  maxPerAtom: uint().describe("Base units; zero is reported verbatim and not interpreted."),
  maxPerPeriod: uint().describe("Base units; zero is reported verbatim and not interpreted."),
  lifetimeCap: uint().describe("Base units; zero is reported verbatim and not interpreted."),
  periodSeconds: uint(),
  lifetimeSpent: uint(),
  maxQuantity: uint(),
  minGrossValue: uint(),
  profileScope: hex32(),
  counterpartyScope: address(),
  objectScope: hex32(),
  assetScope: hex32().describe("bytes32 asset scope, verbatim from DelegationManager."),
});

export const jobObservationSchema = z
  .strictObject({
    jobRef: jobRef("The job reference this observation is about."),
    action: z.enum(JOB_ACTIONS),
    kind: z
      .enum(JOB_OBSERVATION_KINDS)
      .describe(
        "MCP classification of what the owning application ledger reported. SUBMITTED is not finalized. CONFIRMED is a ledger claim, not canonical chain proof.",
      ),
    upstreamCode: upstreamCode(),
    atomId: hex32().nullable(),
    transactionHash: hex32().nullable(),
    observedAt: rfc3339(),
  })
  .describe("Owning application ledger observation. Not canonical ATP state.");

export const preflightObservationSchema = z.strictObject({
  jobRef: jobRef("The job reference this simulation is about."),
  action: z.enum(JOB_ACTIONS),
  wouldSucceed: z
    .boolean()
    .describe("True only if the owning backend's exact-action simulation passed at observation time. Never a permission."),
  checks: z
    .array(
      z.strictObject({
        name: z.string().min(3).max(64).regex(PREFLIGHT_CHECK_NAME_PATTERN),
        passed: z.boolean(),
        code: upstreamCode(),
      }),
    )
    .max(MAX_PREFLIGHT_CHECKS),
  observedAt: rfc3339(),
});

// ------------------------------------------------------------- tool outputs

export const getAtomOutput = z
  .discriminatedUnion("status", [
    z.strictObject({ status: z.literal("FOUND"), atom: atomFactsSchema, evidence: chainEvidenceSchema }),
    z.strictObject({ status: z.literal("NOT_FOUND"), atomId: hex32(), evidence: chainEvidenceSchema }),
  ])
  .describe("Canonical AtomCore read at the finalized evidence block.");

export const getDelegationSessionOutput = z
  .discriminatedUnion("status", [
    z.strictObject({
      status: z.literal("FOUND"),
      sessionRef: sessionRef("The session reference that was resolved."),
      session: sessionFactsSchema,
      evidence: chainEvidenceSchema,
    }),
    z.strictObject({
      status: z.literal("NOT_FOUND"),
      sessionRef: sessionRef("The session reference that was resolved."),
      sessionId: hex32(),
      evidence: chainEvidenceSchema,
    }),
  ])
  .describe("DelegationManager session facts at the finalized evidence block. An observation, not a grant.");

export const getExecutionAttemptOutput = z.strictObject({
  status: z.literal("OBSERVED"),
  source: z.literal("APPLICATION_LEDGER"),
  job: jobObservationSchema,
});

export const simulateAuthorizedActionOutput = z.strictObject({
  status: z.literal("OBSERVED"),
  source: z.literal("APPLICATION_BACKEND_SIMULATION"),
  authorizes: z
    .literal(false)
    .describe("Always false: a simulation is an observation and never authorizes execution."),
  preflight: preflightObservationSchema,
});

export const requestAuthorizedExecutionOutput = z
  .strictObject({
    status: z.literal("OBSERVED"),
    source: z.literal("APPLICATION_LEDGER"),
    requestId: requestId(),
    job: jobObservationSchema,
  })
  .describe(
    "What the owning application ledger reported after the request. Never a success claim: read atp_get_execution_result for canonical readback.",
  );

export const chainReadbackSchema = z
  .discriminatedUnion("status", [
    z.strictObject({ status: z.literal("ATOM_OBSERVED"), atom: atomFactsSchema, evidence: chainEvidenceSchema }),
    z.strictObject({
      status: z.literal("ATOM_NOT_OBSERVED_AT_FINALIZED_BLOCK"),
      atomId: hex32(),
      evidence: chainEvidenceSchema,
    }),
    z.strictObject({ status: z.literal("UNAVAILABLE"), reasonCode: z.string().regex(REASON_CODE_PATTERN) }),
    z.strictObject({
      status: z.literal("NOT_PERFORMED"),
      reasonCode: z.enum(["LEDGER_KIND_NOT_CONFIRMED", "LEDGER_HAS_NO_ATOM_ID"]),
    }),
  ])
  .describe(
    "Independent AtomCore readback, attempted only for a ledger CONFIRMED observation bound to an Atom. Only ATOM_OBSERVED is canonical evidence that the Atom exists.",
  );

export const getExecutionResultOutput = z
  .strictObject({
    status: z.literal("OBSERVED"),
    source: z.literal("APPLICATION_LEDGER"),
    job: jobObservationSchema,
    chainReadback: chainReadbackSchema,
  })
  .describe(
    "Ledger CONFIRMED without chainReadback ATOM_OBSERVED is not canonical proof. SUBMITTED is not finalized. ATP AtomState FINALIZED is not the same as chain finality of the evidence block.",
  );

// ------------------------------------------------------------------- errors

export const toolErrorSchema = z
  .strictObject({
    status: z.literal("ERROR"),
    error: z.strictObject({
      category: z.enum(ERROR_CATEGORIES),
      reasonCode: z.string().regex(REASON_CODE_PATTERN),
      retrySafe: z.boolean(),
      correlationId: z.string().min(1).max(MAX_REF_LENGTH).regex(CORRELATION_ID_PATTERN),
    }),
  })
  .describe("structuredContent of every isError tool result produced by this server.");

export type ToolErrorContent = z.output<typeof toolErrorSchema>;

// ---------------------------------------------------------- per-tool table

export const TOOL_SCHEMAS = {
  atp_get_atom: { input: getAtomInput, output: getAtomOutput },
  atp_get_delegation_session: { input: getDelegationSessionInput, output: getDelegationSessionOutput },
  atp_get_execution_attempt: { input: jobRefInput, output: getExecutionAttemptOutput },
  atp_simulate_authorized_action: { input: jobRefInput, output: simulateAuthorizedActionOutput },
  atp_request_authorized_execution: { input: requestExecutionInput, output: requestAuthorizedExecutionOutput },
  atp_get_execution_result: { input: jobRefInput, output: getExecutionResultOutput },
} as const satisfies { readonly [K in ToolName]: { readonly input: z.ZodObject; readonly output: z.ZodType } };
