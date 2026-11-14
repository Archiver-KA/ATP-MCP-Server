/**
 * Hand-reviewed ABI fragments for the ONLY calls this reader makes.
 *
 * Copied field-for-field (name, type, internalType, component order,
 * stateMutability) from the forge outputs recorded in PROVENANCE:
 *   AtomCore.sol/AtomCore.json           sha256 c8178c6d7b99cfa9dd42224c20704f2f8328fc039661d414b94c675d58361886
 *   DelegationManager.sol/DelegationManager.json sha256 f5b86675688c94c13b262d67cefd13e1e0179d8866b92414df08d93b7c058c3f
 * tests/integration/chain-abi-provenance.test.ts re-derives every fragment from
 * those files when the docs checkout is present and always checks the committed
 * ABI_FRAGMENTS_SHA256 below.
 *
 * Deliberately absent: every non-view function, AtomCore.paused() (creation
 * pause only; it does not change any fact this reader returns), events, and any
 * generic/multicall surface.
 */

export const ATOM_CORE_ABI = [
  {
    type: "function",
    name: "atomStatus",
    inputs: [{ name: "atomId", type: "bytes32", internalType: "bytes32" }],
    outputs: [
      { name: "state", type: "uint8", internalType: "enum ATPTypes.AtomState" },
      { name: "outcome", type: "uint8", internalType: "enum ATPTypes.TerminalOutcome" },
      { name: "configId", type: "bytes32", internalType: "bytes32" },
      { name: "completionMode", type: "uint8", internalType: "enum ATPTypes.CompletionMode" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "receiptData",
    inputs: [{ name: "atomId", type: "bytes32", internalType: "bytes32" }],
    outputs: [
      {
        name: "data",
        type: "tuple",
        internalType: "struct IAtomCore.ReceiptData",
        components: [
          { name: "atomId", type: "bytes32", internalType: "bytes32" },
          { name: "configId", type: "bytes32", internalType: "bytes32" },
          { name: "rootBuyer", type: "address", internalType: "address" },
          { name: "rootSeller", type: "address", internalType: "address" },
          { name: "objectRef", type: "bytes32", internalType: "bytes32" },
          { name: "assetId", type: "bytes32", internalType: "bytes32" },
          { name: "quantity", type: "uint256", internalType: "uint256" },
          { name: "openingMode", type: "uint8", internalType: "enum ATPTypes.DisputeOpeningMode" },
          { name: "disputeOpened", type: "bool", internalType: "bool" },
          { name: "openedBy", type: "address", internalType: "address" },
          { name: "route", type: "uint8", internalType: "enum IAtomCore.FinalizationRoute" },
          { name: "finalizedBy", type: "address", internalType: "address" },
          { name: "outcome", type: "uint8", internalType: "enum ATPTypes.TerminalOutcome" },
          { name: "sellerShareBps", type: "uint16", internalType: "uint16" },
          { name: "decisionHash", type: "bytes32", internalType: "bytes32" },
          { name: "evidenceHash", type: "bytes32", internalType: "bytes32" },
          { name: "resolutionId", type: "bytes32", internalType: "bytes32" },
          { name: "caseNonce", type: "uint64", internalType: "uint64" },
          { name: "finalizedAt", type: "uint64", internalType: "uint64" },
          { name: "caseTraceSequence", type: "uint64", internalType: "uint64" },
          { name: "caseTraceRoot", type: "bytes32", internalType: "bytes32" },
          { name: "finalized", type: "bool", internalType: "bool" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "protocolVersion",
    inputs: [],
    outputs: [{ name: "", type: "string", internalType: "string" }],
    stateMutability: "pure",
  },
  {
    type: "error",
    name: "AtomNotFound",
    inputs: [{ name: "atomId", type: "bytes32", internalType: "bytes32" }],
  },
] as const;

export const DELEGATION_MANAGER_ABI = [
  {
    type: "function",
    name: "sessionTerms",
    inputs: [{ name: "sessionId", type: "bytes32", internalType: "bytes32" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        internalType: "struct ATPTypes.DelegationTerms",
        components: [
          { name: "root", type: "address", internalType: "address" },
          { name: "delegate", type: "address", internalType: "address" },
          { name: "configId", type: "bytes32", internalType: "bytes32" },
          { name: "profileScope", type: "bytes32", internalType: "bytes32" },
          { name: "settlementToken", type: "address", internalType: "address" },
          { name: "counterpartyScope", type: "address", internalType: "address" },
          { name: "objectScope", type: "bytes32", internalType: "bytes32" },
          { name: "assetScope", type: "bytes32", internalType: "bytes32" },
          { name: "commercialPolicyScope", type: "bytes32", internalType: "bytes32" },
          { name: "assetPolicyScope", type: "bytes32", internalType: "bytes32" },
          { name: "resolutionPolicyScope", type: "bytes32", internalType: "bytes32" },
          { name: "completionModeMask", type: "uint8", internalType: "uint8" },
          { name: "minAcceptanceWindow", type: "uint64", internalType: "uint64" },
          { name: "maxAcceptanceWindow", type: "uint64", internalType: "uint64" },
          { name: "minReacceptanceWindow", type: "uint64", internalType: "uint64" },
          { name: "maxReacceptanceWindow", type: "uint64", internalType: "uint64" },
          { name: "minExecutionDuration", type: "uint64", internalType: "uint64" },
          { name: "maxExecutionDuration", type: "uint64", internalType: "uint64" },
          { name: "minChallengeWindow", type: "uint64", internalType: "uint64" },
          { name: "maxChallengeWindow", type: "uint64", internalType: "uint64" },
          { name: "actionMask", type: "uint256", internalType: "uint256" },
          { name: "lifetime", type: "uint8", internalType: "enum ATPTypes.DelegationLifetime" },
          { name: "validUntil", type: "uint64", internalType: "uint64" },
          { name: "periodSeconds", type: "uint64", internalType: "uint64" },
          { name: "maxPerAtom", type: "uint256", internalType: "uint256" },
          { name: "maxPerPeriod", type: "uint256", internalType: "uint256" },
          { name: "lifetimeCap", type: "uint256", internalType: "uint256" },
          { name: "maxQuantity", type: "uint256", internalType: "uint256" },
          { name: "minGrossValue", type: "uint256", internalType: "uint256" },
          { name: "minUnitPrice", type: "uint256", internalType: "uint256" },
          { name: "maxUnitPrice", type: "uint256", internalType: "uint256" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "isSessionActive",
    inputs: [{ name: "sessionId", type: "bytes32", internalType: "bytes32" }],
    outputs: [{ name: "", type: "bool", internalType: "bool" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "sessionEpoch",
    inputs: [{ name: "sessionId", type: "bytes32", internalType: "bytes32" }],
    outputs: [{ name: "", type: "uint256", internalType: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "rootEpoch",
    inputs: [{ name: "root", type: "address", internalType: "address" }],
    outputs: [{ name: "epoch", type: "uint256", internalType: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "lifetimeSpent",
    inputs: [{ name: "sessionId", type: "bytes32", internalType: "bytes32" }],
    outputs: [{ name: "value", type: "uint256", internalType: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "protocolVersion",
    inputs: [],
    outputs: [{ name: "", type: "string", internalType: "string" }],
    stateMutability: "pure",
  },
  {
    type: "error",
    name: "SessionUnknown",
    inputs: [{ name: "sessionId", type: "bytes32", internalType: "bytes32" }],
  },
] as const;

/**
 * sha256 (hex) of the canonical JSON (recursively key-sorted, no whitespace) of
 * `{ AtomCore: ATOM_CORE_ABI, DelegationManager: DELEGATION_MANAGER_ABI }`.
 * Changing any fragment requires re-reviewing it against the forge JSON.
 */
export const ABI_FRAGMENTS_SHA256 = "ce24cc01070188905c19f8a72d12c36c28249918ebb972d4c5df6c87e0def5a0";
