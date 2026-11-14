/**
 * Shared, authority-free vocabulary. Nothing in this file grants a permission:
 * every value is an observation or an identifier.
 */

export type Hex = `0x${string}`;
/** 32-byte lowercase hex. */
export type Hex32 = `0x${string}`;
/** 20-byte lowercase hex address. */
export type Address = `0x${string}`;
/** Unsigned integer in base units as a decimal string. Never a JS number, never a decimal fraction. */
export type UintString = string;

export const APPLICATIONS = ["sinera", "dashboard"] as const;
export type Application = (typeof APPLICATIONS)[number];

/** OAuth scopes of THIS resource server. They are front-end permissions only (Layer A), never ATP action bits. */
export const SCOPES = {
  read: "atp:read",
  preflight: "atp:preflight",
  execute: "atp:execute",
} as const;
export type Scope = (typeof SCOPES)[keyof typeof SCOPES];

/**
 * Result of validating the MCP bearer token. Built only by src/auth from a
 * verified token and server-side client configuration; never from tool input.
 */
export interface AuthenticatedCaller {
  readonly issuer: string;
  readonly subject: string;
  readonly clientId: string;
  /** Selected from the server-side client registry. A tool argument can never change it. */
  readonly application: Application;
  readonly scopes: ReadonlySet<string>;
  /** Seconds since epoch. */
  readonly expiresAt: number;
}

/**
 * What a backend adapter is told about the caller. It deliberately contains
 * no token: the inbound MCP bearer is never forwarded downstream.
 */
export interface CallerAssertion {
  readonly issuer: string;
  readonly subject: string;
  readonly clientId: string;
}

export interface RequestContext {
  readonly correlationId: string;
  readonly caller: AuthenticatedCaller;
  readonly signal: AbortSignal | undefined;
}

// ---------------------------------------------------------------- ATP enums
// Ordinals are normative (ATP 2.4.0 specification §3). Index === ABI ordinal.

export const ATOM_STATES = ["PENDING_ACCEPTANCE", "PENDING_REACCEPTANCE", "ACTIVE", "DISPUTED", "FINALIZED"] as const;
export type AtomState = (typeof ATOM_STATES)[number];

export const TERMINAL_OUTCOMES = ["NONE", "RELEASE", "REFUND", "SPLIT", "CANCELLED", "EXPIRED"] as const;
export type TerminalOutcome = (typeof TERMINAL_OUTCOMES)[number];

export const COMPLETION_MODES = ["ROOT_ONLY", "ROOT_OR_DELEGATE", "TIMEOUT_ONLY"] as const;
export type CompletionMode = (typeof COMPLETION_MODES)[number];

export const DISPUTE_OPENING_MODES = ["UNSET", "DISABLED", "EITHER_ROOT"] as const;
export type DisputeOpeningMode = (typeof DISPUTE_OPENING_MODES)[number];

export const FINALIZATION_ROUTES = [
  "NONE",
  "BUYER_COMPLETION_ROOT",
  "BUYER_COMPLETION_DELEGATE",
  "ACTIVE_TIMEOUT",
  "CANCELLED",
  "EXPIRED",
  "DISPUTE_BUYER_SELLER",
  "DISPUTE_SINERA_BUYER",
  "DISPUTE_SINERA_SELLER",
  "DISPUTE_ARBITRATION_AWARD",
] as const;
export type FinalizationRoute = (typeof FINALIZATION_ROUTES)[number];

export const DELEGATION_LIFETIMES = ["ONE_SHOT", "UNTIL_TIMESTAMP", "NO_EXPIRY"] as const;
export type DelegationLifetime = (typeof DELEGATION_LIFETIMES)[number];

/** ATP 2.4.0 specification §11. Bit value -> name. No other delegated action exists. */
export const SESSION_ACTION_BITS = {
  BUY_CREATE_AND_ESCROW: 1n,
  SELL_ACCEPT_ORIGINAL: 2n,
  SELL_PROPOSE_REVISION: 4n,
  BUY_REACCEPT_TERMS: 8n,
  BUY_CONFIRM_COMPLETION: 16n,
} as const;
export type SessionAction = keyof typeof SESSION_ACTION_BITS;
export const SESSION_ACTIONS = Object.keys(SESSION_ACTION_BITS) as readonly SessionAction[];

// ------------------------------------------------------------ chain evidence

export interface ChainEvidence {
  readonly source: "ATP_CHAIN_READ";
  readonly chainId: number;
  readonly deploymentId: string;
  readonly protocolVersion: string;
  readonly configId: Hex32;
  readonly blockNumber: UintString;
  readonly blockHash: Hex32;
  /** Unix seconds of the observed block. */
  readonly blockTimestamp: UintString;
  /**
   * FINALIZED = read pinned to the RPC "finalized" block by hash.
   * This is chain-consensus finality of the observation block, which is
   * distinct from the ATP AtomState FINALIZED.
   */
  readonly finality: "FINALIZED";
  /** Runtime bytecode hash of every contract read matched the pinned deployment at this block. */
  readonly runtimeVerified: true;
}

export interface AtomFacts {
  readonly atomId: Hex32;
  readonly state: AtomState;
  readonly terminalOutcome: TerminalOutcome;
  readonly configId: Hex32;
  readonly completionMode: CompletionMode;
  readonly rootBuyer: Address;
  readonly rootSeller: Address;
  readonly objectRef: Hex32;
  /** bytes32 on-chain (IAtomCore.ReceiptData.assetId): lowercase 32-byte hex, never a decimal. */
  readonly assetId: Hex32;
  readonly quantity: UintString;
  readonly disputeOpeningMode: DisputeOpeningMode;
  readonly disputeOpened: boolean;
  readonly finalized: boolean;
  readonly finalizationRoute: FinalizationRoute;
  readonly finalizedBy: Address | null;
  /** Unix seconds; null unless finalized. */
  readonly finalizedAt: UintString | null;
  readonly sellerShareBps: number | null;
}

export type AtomObservation =
  | { readonly found: true; readonly atom: AtomFacts; readonly evidence: ChainEvidence }
  | { readonly found: false; readonly atomId: Hex32; readonly evidence: ChainEvidence };

export interface SessionFacts {
  readonly sessionId: Hex32;
  readonly root: Address;
  readonly delegate: Address;
  readonly configId: Hex32;
  readonly settlementToken: Address;
  readonly actionMask: UintString;
  /** Decoded from actionMask. Unknown bits make the read fail closed instead of being dropped. */
  readonly actions: readonly SessionAction[];
  readonly completionModeMask: number;
  readonly lifetime: DelegationLifetime;
  /** Unix seconds; "0" when the lifetime has no timestamp. */
  readonly validUntil: UintString;
  /** DelegationManager.isSessionActive at the evidence block. */
  readonly active: boolean;
  readonly sessionEpoch: UintString;
  readonly rootEpoch: UintString;
  readonly epochCurrent: boolean;
  /**
   * Caps in settlement-token base units. Zero is reported verbatim and is NOT
   * interpreted here: per-Atom zero differs from disabled period/lifetime caps.
   */
  readonly maxPerAtom: UintString;
  readonly maxPerPeriod: UintString;
  readonly lifetimeCap: UintString;
  readonly periodSeconds: UintString;
  readonly lifetimeSpent: UintString;
  readonly maxQuantity: UintString;
  readonly minGrossValue: UintString;
  readonly profileScope: Hex32;
  readonly counterpartyScope: Address;
  readonly objectScope: Hex32;
  /** bytes32 on-chain (ATPTypes.DelegationTerms.assetScope): lowercase 32-byte hex, never a decimal. */
  readonly assetScope: Hex32;
}

export type SessionObservation =
  | { readonly found: true; readonly session: SessionFacts; readonly evidence: ChainEvidence }
  | { readonly found: false; readonly sessionId: Hex32; readonly evidence: ChainEvidence };

// ------------------------------------------------- application-ledger views

/** Actions the owning application documents an execution route for. */
export const JOB_ACTIONS = ["PAY", "ACCEPT"] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

/**
 * Normalized MCP observation categories for an application-owned job.
 * They classify what the OWNING LEDGER reported; they are not ledger states
 * and MCP never writes them anywhere.
 */
export const JOB_OBSERVATION_KINDS = [
  "QUEUED",
  "HELD",
  "SUBMITTED",
  "RECONCILIATION_REQUIRED",
  "CONFIRMED",
  "NO_EFFECT",
  "REJECTED",
] as const;
export type JobObservationKind = (typeof JOB_OBSERVATION_KINDS)[number];

export interface JobObservation {
  readonly jobRef: string;
  readonly action: JobAction;
  readonly kind: JobObservationKind;
  /** Producer's own code, passed through after strict pattern validation (e.g. PAID, AMBIGUOUS, KILL_SWITCH). */
  readonly upstreamCode: string;
  /** Set only when the owning ledger has bound this job to an Atom. */
  readonly atomId: Hex32 | null;
  readonly transactionHash: Hex32 | null;
  /** RFC 3339 timestamp reported by the owning ledger. */
  readonly observedAt: string;
}

export interface SessionBinding {
  readonly sessionRef: string;
  readonly chainId: number;
  readonly sessionId: Hex32;
}

export interface PreflightCheck {
  readonly name: string;
  readonly passed: boolean;
  readonly code: string;
}

export interface PreflightObservation {
  readonly jobRef: string;
  readonly action: JobAction;
  /** True only if the owning backend's exact-action simulation passed. Never a permission. */
  readonly wouldSucceed: boolean;
  readonly checks: readonly PreflightCheck[];
  readonly observedAt: string;
}
