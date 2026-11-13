/**
 * Front-end (Layer A) authorization for the fixed ATP MCP tool catalog.
 *
 * Pure and synchronous: no I/O, no clock, no caching. Every decision is
 * deny-by-default and is recomputed on every call. Passing this check never
 * grants ATP authority: the owning application backend and the ATP contracts
 * enforce tenant, Root, session and action independently.
 */
import { AtpError } from "../core/errors.ts";
import type { FeatureGates } from "../core/ports.ts";
import type { AuthenticatedCaller, Scope } from "../core/types.ts";
import { APPLICATIONS, SCOPES } from "../core/types.ts";

/** The fixed catalog. Adding a name here without a policy row fails type-checking. */
export const TOOL_NAMES = [
  "atp_get_atom",
  "atp_get_delegation_session",
  "atp_get_execution_attempt",
  "atp_simulate_authorized_action",
  "atp_request_authorized_execution",
  "atp_get_execution_result",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const RISK_CLASSES = ["READ", "PREFLIGHT", "EXECUTE"] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];

export interface ToolPolicy {
  readonly riskClass: RiskClass;
  /** Exact OAuth scope string required. No implication between scopes, no prefix or wildcard matching. */
  readonly requiredScope: Scope;
  /** True when the tool needs the caller's owning application backend. */
  readonly needsBackend: boolean;
  /** Tokens consumed from the caller's rate-limit bucket before any other work. */
  readonly rateCost: number;
}

/** Scope required per risk class. Execute does not imply read/preflight and vice versa. */
export const SCOPE_BY_RISK_CLASS = {
  READ: SCOPES.read,
  PREFLIGHT: SCOPES.preflight,
  EXECUTE: SCOPES.execute,
} as const satisfies Record<RiskClass, Scope>;

/**
 * Single source of truth iterated by tool registration and by the tests.
 * `satisfies { [K in ToolName]: ToolPolicy }` makes a missing or extra row a
 * compile error; tests/security/policy-table.test.ts checks it at runtime.
 */
export const TOOL_POLICIES = {
  atp_get_atom: { riskClass: "READ", requiredScope: SCOPES.read, needsBackend: false, rateCost: 1 },
  atp_get_delegation_session: { riskClass: "READ", requiredScope: SCOPES.read, needsBackend: true, rateCost: 1 },
  atp_get_execution_attempt: { riskClass: "READ", requiredScope: SCOPES.read, needsBackend: true, rateCost: 1 },
  atp_simulate_authorized_action: {
    riskClass: "PREFLIGHT",
    requiredScope: SCOPES.preflight,
    needsBackend: true,
    rateCost: 3,
  },
  atp_request_authorized_execution: {
    riskClass: "EXECUTE",
    requiredScope: SCOPES.execute,
    needsBackend: true,
    rateCost: 5,
  },
  atp_get_execution_result: { riskClass: "READ", requiredScope: SCOPES.read, needsBackend: true, rateCost: 1 },
} as const satisfies { readonly [K in ToolName]: ToolPolicy };

export function isToolName(value: string): value is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(value);
}

export function toolPolicy(tool: ToolName): ToolPolicy {
  return TOOL_POLICIES[tool];
}

export interface AuthorizeToolCallInput {
  readonly tool: ToolName;
  readonly caller: AuthenticatedCaller;
  readonly gates: FeatureGates;
}

/**
 * Throws AtpError when the call must be denied; returns the policy row otherwise.
 *
 * Order: known tool → exact scope → operator gate for the tool's risk class.
 * A gate that throws or returns anything other than the boolean `true` denies.
 */
export function authorizeToolCall(input: AuthorizeToolCallInput): ToolPolicy {
  const { tool, caller, gates } = input;
  if (!isToolName(tool)) {
    throw new AtpError("FORBIDDEN", "UNKNOWN_TOOL");
  }
  if (!(APPLICATIONS as readonly string[]).includes(caller.application)) {
    throw new AtpError("FORBIDDEN", "UNKNOWN_APPLICATION");
  }
  const policy = TOOL_POLICIES[tool];
  if (SCOPE_BY_RISK_CLASS[policy.riskClass] !== policy.requiredScope) {
    // Table corruption is a programming error; never allow on it.
    throw new AtpError("FORBIDDEN", "POLICY_TABLE_INCONSISTENT");
  }
  if (!hasExactScope(caller, policy.requiredScope)) {
    throw new AtpError("FORBIDDEN", "INSUFFICIENT_SCOPE");
  }
  switch (policy.riskClass) {
    case "READ":
      return policy;
    case "PREFLIGHT":
      if (!gateOpen(() => gates.preflightEnabled(caller.application))) {
        throw new AtpError("BLOCKED_POLICY", "PREFLIGHT_DISABLED");
      }
      return policy;
    case "EXECUTE":
      if (!gateOpen(() => gates.executionEnabled(caller.application))) {
        throw new AtpError("BLOCKED_POLICY", "EXECUTION_DISABLED");
      }
      return policy;
  }
}

/** Exact membership in the verified scope set; no normalisation, prefix or wildcard semantics. */
export function hasExactScope(caller: AuthenticatedCaller, scope: Scope): boolean {
  const scopes: unknown = caller.scopes;
  if (!(scopes instanceof Set)) return false;
  return scopes.has(scope);
}

function gateOpen(read: () => boolean): boolean {
  try {
    return read() === true;
  } catch {
    return false;
  }
}
