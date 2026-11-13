/**
 * The one tool pipeline (implemented once, used by all six tools):
 *
 *   input re-validation → rate limit → policy (scope, gate, deployment precheck)
 *   → backend selection → handler → output validation → audit → result
 *
 * Every denial before "handler" makes zero chain/backend calls. A handler or
 * adapter value that fails output validation is a fail-closed error and is
 * never passed through. Only AtpError category/reasonCode/retrySafe and the
 * server correlation id ever reach the caller on failure.
 */
import type * as z from "zod";
import { AtpError, isAtpError } from "../core/errors.ts";
import type { ApplicationBackend, ApplicationBackends, AuditEvent, BackendCallOptions, DeploymentPin } from "../core/ports.ts";
import type { Application, CallerAssertion, ChainEvidence } from "../core/types.ts";
import { additionalToolCost, rateLimitKey } from "../core/rate-limit.ts";
import { authorizeToolCall } from "../policy/tool-policy.ts";
import type { ToolName, ToolPolicy } from "../policy/tool-policy.ts";
import type { ToolDeps, ToolRequest } from "./deps.ts";
import { toolErrorSchema } from "./schemas.ts";
import type { ToolErrorContent } from "./schemas.ts";

/** What a handler may use. The backend is the caller's application backend, chosen server-side only. */
export interface HandlerContext {
  readonly deps: ToolDeps;
  readonly assertion: CallerAssertion;
  readonly signal: AbortSignal;
  /** Passed to every backend call: the combined signal plus this call's server correlation id. */
  readonly backendOptions: BackendCallOptions;
  /** Throws BLOCKED_INTEGRATION unless the tool's policy selected a backend. */
  backend(): ApplicationBackend;
  /** Record allow-listed audit facts (chain id, evidence block number). */
  observe(evidence: Pick<ChainEvidence, "chainId" | "blockNumber">): void;
}

export interface ToolImplementation {
  readonly input: z.ZodObject;
  readonly output: z.ZodType;
  /** Pure checks that run in the policy step, before any downstream call. */
  precheck(args: unknown, deps: ToolDeps): void;
  run(args: unknown, ctx: HandlerContext): Promise<unknown>;
}

/** Typed definition helper: re-parses arguments with the tool's own schema, no casts. */
export function defineTool<I extends z.ZodObject, O extends z.ZodType>(definition: {
  readonly input: I;
  readonly output: O;
  readonly precheck?: (args: z.output<I>, deps: ToolDeps) => void;
  readonly run: (args: z.output<I>, ctx: HandlerContext) => Promise<z.input<O>>;
}): ToolImplementation {
  const parse = (raw: unknown): z.output<I> => {
    const parsed = definition.input.safeParse(raw);
    if (!parsed.success) throw new AtpError("INVALID_INPUT", "INPUT_SCHEMA_VIOLATION");
    return parsed.data;
  };
  return {
    input: definition.input,
    output: definition.output,
    precheck: (raw, deps) => {
      const args = parse(raw);
      definition.precheck?.(args, deps);
    },
    run: (raw, ctx) => definition.run(parse(raw), ctx),
  };
}

export interface ToolCallOutcome {
  readonly isError: boolean;
  readonly structuredContent: Record<string, unknown>;
  readonly text: string;
}

export interface RunToolInput {
  readonly name: ToolName;
  readonly policy: ToolPolicy;
  readonly implementation: ToolImplementation;
  readonly args: unknown;
  readonly deps: ToolDeps;
  readonly request: ToolRequest;
  /** The SDK's per-call cancellation signal. */
  readonly callSignal: AbortSignal | undefined;
}

export async function runTool(input: RunToolInput): Promise<ToolCallOutcome> {
  const { name, policy, implementation, deps, request } = input;
  const caller = request.caller;
  const started = performance.now();
  const auditFacts: { jobRef?: string; chainId?: number; blockNumber?: string } = {};
  let decision: "ALLOW" | "DENY" = "DENY";

  try {
    // 0. Re-validate arguments with the tool's own strict schema (the SDK already did; never trust a layer's conclusion).
    const parsedArgs = implementation.input.safeParse(input.args);
    if (!parsedArgs.success) throw new AtpError("INVALID_INPUT", "INPUT_SCHEMA_VIOLATION");
    const jobRef = parsedArgs.data["jobRef"];
    if (typeof jobRef === "string") auditFacts.jobRef = jobRef;

    // 1. Rate limit (bounded work; not an authority). The transport already
    //    charged TRANSPORT_REQUEST_COST under the same key for this request;
    //    only the tool's additional cost is charged here (src/core/rate-limit.ts).
    const extraCost = additionalToolCost(policy.rateCost);
    if (extraCost !== 0 && !consume(deps, rateLimitKey(caller), extraCost)) {
      throw new AtpError("RATE_LIMITED", "RATE_LIMIT_EXCEEDED", { retrySafe: true });
    }

    // 2. Policy: exact scope, operator gate, deployment locator.
    authorizeToolCall({ tool: name, caller, gates: deps.gates });
    implementation.precheck(parsedArgs.data, deps);

    // 3. Backend: selected from the verified caller's application only.
    const backend = policy.needsBackend ? selectBackend(deps.backends, caller.application) : undefined;

    const signal = combineSignals(request.signal, input.callSignal);
    if (signal.aborted) throw new AtpError("DEPENDENCY_UNAVAILABLE", "REQUEST_CANCELLED");
    decision = "ALLOW";

    // 4. Handler.
    const assertion: CallerAssertion = Object.freeze({
      issuer: caller.issuer,
      subject: caller.subject,
      clientId: caller.clientId,
    });
    const raw = await implementation.run(parsedArgs.data, {
      deps,
      assertion,
      signal,
      backendOptions: Object.freeze({ signal, correlationId: request.correlationId }),
      backend: () => {
        if (backend === undefined) throw new AtpError("BLOCKED_INTEGRATION", "BACKEND_NOT_SELECTED");
        return backend;
      },
      observe: (evidence) => {
        auditFacts.chainId = evidence.chainId;
        auditFacts.blockNumber = evidence.blockNumber;
      },
    });

    // 5. Output validation: fail closed, never pass an unvalidated value through.
    const output = implementation.output.safeParse(raw);
    if (!output.success || !isPlainRecord(output.data)) {
      throw policy.riskClass === "EXECUTE"
        ? new AtpError("RECONCILIATION_REQUIRED", "BACKEND_RESPONSE_INVALID")
        : new AtpError("DEPENDENCY_UNAVAILABLE", "OUTPUT_VALIDATION_FAILED");
    }
    const structuredContent = output.data;
    emitToolAudit(deps, request, name, {
      decision,
      outcome: outcomeOf(structuredContent),
      elapsedMs: elapsed(started),
      ...auditFacts,
    });
    return { isError: false, structuredContent, text: JSON.stringify(structuredContent) };
  } catch (thrown) {
    const error = toAtpError(thrown);
    const content = errorContent(error, request.correlationId);
    emitToolAudit(deps, request, name, {
      decision,
      outcome: "ERROR",
      errorCategory: content.error.category,
      reasonCode: content.error.reasonCode,
      elapsedMs: elapsed(started),
      ...auditFacts,
      ...(error.internalDetail === undefined ? {} : { internalDetail: error.internalDetail }),
    });
    return { isError: true, structuredContent: content, text: JSON.stringify(content) };
  }
}

/** Unknown throwables are mapped fail-closed with no detail. */
export function toAtpError(thrown: unknown): AtpError {
  if (isAtpError(thrown)) return thrown;
  return new AtpError("DEPENDENCY_UNAVAILABLE", "UNCLASSIFIED_FAILURE");
}

export function errorContent(error: AtpError, correlationId: string): ToolErrorContent {
  const candidate = {
    status: "ERROR",
    error: {
      category: error.category,
      reasonCode: error.reasonCode,
      retrySafe: error.retrySafe === true,
      correlationId,
    },
  };
  const parsed = toolErrorSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  return {
    status: "ERROR",
    error: {
      category: "DEPENDENCY_UNAVAILABLE",
      reasonCode: "ERROR_ENCODING_FAILED",
      retrySafe: false,
      correlationId,
    },
  };
}

export function selectBackend(backends: ApplicationBackends, application: Application): ApplicationBackend {
  if (!Object.hasOwn(backends, application)) {
    throw new AtpError("BLOCKED_INTEGRATION", "BACKEND_NOT_CONFIGURED");
  }
  const backend = backends[application];
  if (backend.application !== application) {
    throw new AtpError("BLOCKED_INTEGRATION", "BACKEND_APPLICATION_MISMATCH");
  }
  if (backend.available !== true) {
    throw new AtpError("BLOCKED_INTEGRATION", "BACKEND_NOT_CONFIGURED");
  }
  return backend;
}

/** Validate an adapter-produced value strictly; unknown keys and bad values fail closed. */
export function parseDownstream<S extends z.ZodType>(schema: S, value: unknown, failure: AtpError): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw failure;
  return parsed.data;
}

export function assertEvidencePinned(evidence: ChainEvidence, pin: DeploymentPin): void {
  if (evidence.chainId !== pin.chainId || evidence.deploymentId !== pin.deploymentId) {
    throw new AtpError("UNSUPPORTED_DEPLOYMENT", "EVIDENCE_DEPLOYMENT_MISMATCH");
  }
}

function consume(deps: ToolDeps, key: string, cost: number): boolean {
  try {
    return deps.rateLimiter.tryConsume(key, cost) === true;
  } catch {
    return false;
  }
}

function combineSignals(a: AbortSignal | undefined, b: AbortSignal | undefined): AbortSignal {
  const signals = [a, b].filter((s): s is AbortSignal => s !== undefined);
  if (signals.length === 0) return new AbortController().signal;
  return AbortSignal.any(signals);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function outcomeOf(content: Record<string, unknown>): string {
  const job = content["job"];
  if (isPlainRecord(job) && typeof job["kind"] === "string") return job["kind"];
  const status = content["status"];
  return typeof status === "string" ? status : "UNKNOWN";
}

function elapsed(started: number): number {
  return Math.max(0, Math.round(performance.now() - started));
}

type ToolAuditFields = Pick<
  AuditEvent,
  "decision" | "outcome" | "errorCategory" | "reasonCode" | "jobRef" | "chainId" | "blockNumber" | "elapsedMs" | "internalDetail"
>;

function emitToolAudit(deps: ToolDeps, request: ToolRequest, tool: ToolName, fields: ToolAuditFields): void {
  emitAudit(deps, {
    event: "tool_call",
    correlationId: request.correlationId,
    tool,
    application: request.caller.application,
    clientId: request.caller.clientId,
    subject: request.caller.subject,
    ...fields,
  });
}

/** Audit never changes the tool result: a failing sink is swallowed (the effect, if any, already happened). */
export function emitAudit(deps: ToolDeps, event: AuditEvent): void {
  try {
    deps.audit.emit(event);
  } catch {
    // Intentionally ignored; see doc comment.
  }
}
