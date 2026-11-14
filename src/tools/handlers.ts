/**
 * Per-tool semantics. Handlers talk to the ChainReader / ApplicationBackend
 * PORTS only and never import a concrete adapter. Every downstream value is
 * strictly re-validated and cross-checked against what was asked for before
 * it can become part of a result.
 */
import * as z from "zod";
import { AtpError, isAtpError, isPreSendFailure } from "../core/errors.ts";
import type { AtomObservation, JobObservation, SessionObservation } from "../core/types.ts";
import { assertAtomLocatorPinned, assertSessionChainPinned } from "../policy/deployment.ts";
import type { ToolName } from "../policy/tool-policy.ts";
import { assertEvidencePinned, defineTool, parseDownstream } from "./pipeline.ts";
import type { HandlerContext, ToolImplementation } from "./pipeline.ts";
import {
  HEX32_PATTERN,
  SESSION_REF_PATTERN,
  TOOL_SCHEMAS,
  chainReadbackSchema,
  jobObservationSchema,
  preflightObservationSchema,
} from "./schemas.ts";

const backendInvalid = () => new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_INVALID");
const backendMismatch = () => new AtpError("DEPENDENCY_UNAVAILABLE", "BACKEND_RESPONSE_MISMATCH");
const chainMismatch = () => new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_MISMATCH");

const sessionBindingSchema = z.strictObject({
  sessionRef: z.string().regex(SESSION_REF_PATTERN),
  chainId: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
  sessionId: z.string().regex(HEX32_PATTERN),
});

function readAtomObservation(observation: AtomObservation, atomId: string, ctx: HandlerContext) {
  assertEvidencePinned(observation.evidence, ctx.deps.chain.deployment);
  ctx.observe(observation.evidence);
  if (observation.found === true) {
    if (observation.atom.atomId !== atomId) throw chainMismatch();
    return { status: "FOUND" as const, atom: observation.atom, evidence: observation.evidence };
  }
  if (observation.found === false) {
    if (observation.atomId !== atomId) throw chainMismatch();
    return { status: "NOT_FOUND" as const, atomId: observation.atomId, evidence: observation.evidence };
  }
  throw new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_INVALID");
}

function readSessionObservation(observation: SessionObservation, sessionRef: string, sessionId: string, ctx: HandlerContext) {
  assertEvidencePinned(observation.evidence, ctx.deps.chain.deployment);
  ctx.observe(observation.evidence);
  if (observation.found === true) {
    if (observation.session.sessionId !== sessionId) throw chainMismatch();
    // Copy (not strip): any unknown key on the adapter object still fails strict output validation.
    const session = { ...observation.session, actions: [...observation.session.actions] };
    return { status: "FOUND" as const, sessionRef, session, evidence: observation.evidence };
  }
  if (observation.found === false) {
    if (observation.sessionId !== sessionId) throw chainMismatch();
    return { status: "NOT_FOUND" as const, sessionRef, sessionId: observation.sessionId, evidence: observation.evidence };
  }
  throw new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_INVALID");
}

function validJob(value: JobObservation, jobRef: string) {
  const job = parseDownstream(jobObservationSchema, value, backendInvalid());
  if (job.jobRef !== jobRef) throw backendMismatch();
  return job;
}

/**
 * Execute-path failure mapping. Nothing on this path is ever retry-safe.
 *  - A pre-send failure (isPreSendFailure: a PRE_SEND_REASON_CODES code with
 *    its bound category, which adapters use only when fetch was never
 *    invoked) is provably not sent: it keeps its real category and code.
 *  - Once the backend may have been reached, an unknown outcome is never
 *    "no effect": every other DEPENDENCY_UNAVAILABLE and every non-AtpError
 *    throwable becomes RECONCILIATION_REQUIRED / EXECUTION_OUTCOME_UNKNOWN.
 *  - Other AtpErrors (definitive backend rejections) keep category and code.
 */
export function mapExecuteFailure(thrown: unknown): AtpError {
  if (isPreSendFailure(thrown)) return notRetrySafe(thrown);
  if (!isAtpError(thrown) || thrown.category === "DEPENDENCY_UNAVAILABLE") {
    return new AtpError("RECONCILIATION_REQUIRED", "EXECUTION_OUTCOME_UNKNOWN");
  }
  return notRetrySafe(thrown);
}

function notRetrySafe(error: AtpError): AtpError {
  if (!error.retrySafe) return error;
  return new AtpError(error.category, error.reasonCode, error.internalDetail === undefined ? {} : { internalDetail: error.internalDetail });
}

export const TOOL_IMPLEMENTATIONS = {
  atp_get_atom: defineTool({
    ...TOOL_SCHEMAS.atp_get_atom,
    precheck: (args, deps) => assertAtomLocatorPinned(args, deps.chain.deployment),
    run: async (args, ctx) => {
      const observation = await ctx.deps.chain.getAtom(toHex(args.atomId), ctx.signal);
      return readAtomObservation(observation, args.atomId, ctx);
    },
  }),

  /**
   * No tool accepts a raw on-chain sessionId: which sessions a caller may see
   * is an application decision (tenant/Root binding), so the owning backend
   * resolves the opaque sessionRef first and MCP reads only what it returns.
   */
  atp_get_delegation_session: defineTool({
    ...TOOL_SCHEMAS.atp_get_delegation_session,
    run: async (args, ctx) => {
      const rawBinding = await ctx.backend().resolveSession(ctx.assertion, args.sessionRef, ctx.backendOptions);
      const binding = parseDownstream(sessionBindingSchema, rawBinding, backendInvalid());
      if (binding.sessionRef !== args.sessionRef) throw backendMismatch();
      assertSessionChainPinned(binding.chainId, ctx.deps.chain.deployment);
      const observation = await ctx.deps.chain.getSession(toHex(binding.sessionId), ctx.signal);
      return readSessionObservation(observation, args.sessionRef, binding.sessionId, ctx);
    },
  }),

  atp_get_execution_attempt: defineTool({
    ...TOOL_SCHEMAS.atp_get_execution_attempt,
    run: async (args, ctx) => {
      const job = validJob(await ctx.backend().getExecutionAttempt(ctx.assertion, args.jobRef, ctx.backendOptions), args.jobRef);
      return { status: "OBSERVED" as const, source: "APPLICATION_LEDGER" as const, job };
    },
  }),

  atp_simulate_authorized_action: defineTool({
    ...TOOL_SCHEMAS.atp_simulate_authorized_action,
    run: async (args, ctx) => {
      const raw = await ctx.backend().simulateAuthorizedAction(ctx.assertion, args.jobRef, ctx.backendOptions);
      const preflight = parseDownstream(preflightObservationSchema, raw, backendInvalid());
      if (preflight.jobRef !== args.jobRef) throw backendMismatch();
      return {
        status: "OBSERVED" as const,
        source: "APPLICATION_BACKEND_SIMULATION" as const,
        authorizes: false as const,
        preflight,
      };
    },
  }),

  /**
   * Exactly one backend call, no retry, no MCP-side state. Single business
   * effect across concurrent or repeated requests is the owning ledger's
   * obligation (claim/attempt uniqueness); MCP only forwards jobRef+requestId.
   */
  atp_request_authorized_execution: defineTool({
    ...TOOL_SCHEMAS.atp_request_authorized_execution,
    run: async (args, ctx) => {
      const backend = ctx.backend();
      let raw: JobObservation;
      try {
        raw = await backend.requestAuthorizedExecution(
          ctx.assertion,
          { jobRef: args.jobRef, requestId: args.requestId },
          ctx.backendOptions,
        );
      } catch (thrown) {
        throw mapExecuteFailure(thrown);
      }
      const parsed = jobObservationSchema.safeParse(raw);
      if (!parsed.success) throw new AtpError("RECONCILIATION_REQUIRED", "BACKEND_RESPONSE_INVALID");
      if (parsed.data.jobRef !== args.jobRef) throw new AtpError("RECONCILIATION_REQUIRED", "BACKEND_RESPONSE_MISMATCH");
      return {
        status: "OBSERVED" as const,
        source: "APPLICATION_LEDGER" as const,
        requestId: args.requestId,
        job: parsed.data,
      };
    },
  }),

  atp_get_execution_result: defineTool({
    ...TOOL_SCHEMAS.atp_get_execution_result,
    run: async (args, ctx) => {
      const job = validJob(await ctx.backend().getExecutionResult(ctx.assertion, args.jobRef, ctx.backendOptions), args.jobRef);
      return {
        status: "OBSERVED" as const,
        source: "APPLICATION_LEDGER" as const,
        job,
        chainReadback: await chainReadback(job.kind, job.atomId, ctx),
      };
    },
  }),
} as const satisfies { readonly [K in ToolName]: ToolImplementation };

/**
 * Independent AtomCore readback for a ledger CONFIRMED observation. A chain
 * failure never fails the whole call and never upgrades the ledger claim.
 */
async function chainReadback(
  kind: JobObservation["kind"],
  atomId: string | null,
  ctx: HandlerContext,
): Promise<z.output<typeof chainReadbackSchema>> {
  if (kind !== "CONFIRMED") return { status: "NOT_PERFORMED", reasonCode: "LEDGER_KIND_NOT_CONFIRMED" };
  if (atomId === null) return { status: "NOT_PERFORMED", reasonCode: "LEDGER_HAS_NO_ATOM_ID" };
  let candidate: unknown;
  try {
    const read = readAtomObservation(await ctx.deps.chain.getAtom(toHex(atomId), ctx.signal), atomId, ctx);
    candidate =
      read.status === "FOUND"
        ? { status: "ATOM_OBSERVED", atom: read.atom, evidence: read.evidence }
        : { status: "ATOM_NOT_OBSERVED_AT_FINALIZED_BLOCK", atomId: read.atomId, evidence: read.evidence };
  } catch (thrown) {
    return { status: "UNAVAILABLE", reasonCode: isAtpError(thrown) ? thrown.reasonCode : "CHAIN_READ_FAILED" };
  }
  const parsed = chainReadbackSchema.safeParse(candidate);
  if (!parsed.success) return { status: "UNAVAILABLE", reasonCode: "CHAIN_RESPONSE_INVALID" };
  return parsed.data;
}

function toHex(value: string): `0x${string}` {
  if (!HEX32_PATTERN.test(value)) throw new AtpError("INVALID_INPUT", "HEX_INVALID");
  return `0x${value.slice(2)}`;
}
