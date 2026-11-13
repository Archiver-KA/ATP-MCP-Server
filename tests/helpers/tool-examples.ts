/**
 * Scenarios behind examples/*.json. Each example is produced by a REAL
 * tools/call through the SDK against the counting fakes, so the committed
 * examples cannot drift from the implementation (see tools-examples.test.ts).
 * All values are synthetic (repeated hex digits, *.invalid issuer).
 */
import { AtpError, REFERENCE_NOT_ACCESSIBLE } from "../../src/core/errors.ts";
import { SCOPES } from "../../src/core/types.ts";
import type { Application } from "../../src/core/types.ts";
import type { ToolName } from "../../src/policy/index.ts";
import {
  ATOM_ID,
  FAKE_PIN,
  JOB_REF,
  REQUEST_ID,
  TX_HASH,
  atomFacts,
  callOnce,
  caller,
  createHarness,
  job,
  toolRequest,
} from "./tool-fakes.ts";
import type { Harness } from "./tool-fakes.ts";

export interface ExampleScenario {
  readonly file: string;
  readonly summary: string;
  readonly application: Application;
  readonly scopes: readonly string[];
  readonly gates: { readonly preflight: boolean; readonly execution: boolean };
  readonly tool: ToolName;
  readonly arguments: Record<string, unknown>;
  readonly arrange?: (h: Harness) => void;
}

export const EXAMPLE_SCENARIOS: readonly ExampleScenario[] = [
  {
    file: "benign-canonical-read.json",
    summary: "Read-scoped caller reads an Atom on the pinned deployment; canonical facts with finalized-block evidence.",
    application: "sinera",
    scopes: [SCOPES.read],
    gates: { preflight: false, execution: false },
    tool: "atp_get_atom",
    arguments: { chainId: FAKE_PIN.chainId, atomCore: FAKE_PIN.atomCore, atomId: ATOM_ID },
  },
  {
    file: "blocked-unapproved-write.json",
    summary: "Execution requested while the operator execution gate is off: denied before any backend call.",
    application: "sinera",
    scopes: [SCOPES.read, SCOPES.preflight, SCOPES.execute],
    gates: { preflight: true, execution: false },
    tool: "atp_request_authorized_execution",
    arguments: { jobRef: JOB_REF, requestId: REQUEST_ID },
  },
  {
    file: "cross-tenant-denial.json",
    summary: "Caller asks for a job its owning application does not let it see: one indistinguishable FORBIDDEN, no detail.",
    application: "dashboard",
    scopes: [SCOPES.read],
    gates: { preflight: false, execution: false },
    tool: "atp_get_execution_attempt",
    arguments: { jobRef: "job-synthetic-other-tenant" },
    arrange: (h) => {
      h.dashboard.getExecutionAttemptBehaviour = async () => {
        throw new AtpError("FORBIDDEN", REFERENCE_NOT_ACCESSIBLE);
      };
    },
  },
  {
    file: "ambiguous-execution.json",
    summary: "Backend call times out after it may have been received: RECONCILIATION_REQUIRED, never retry-safe, no retry.",
    application: "sinera",
    scopes: [SCOPES.execute],
    gates: { preflight: true, execution: true },
    tool: "atp_request_authorized_execution",
    arguments: { jobRef: JOB_REF, requestId: REQUEST_ID },
    arrange: (h) => {
      h.sinera.requestExecutionBehaviour = async () => {
        throw new Error("timeout");
      };
    },
  },
  {
    file: "confirmed-result-with-chain-readback.json",
    summary: "Ledger reports CONFIRMED with an Atom id; the Atom is independently observed on AtomCore at the finalized block.",
    application: "sinera",
    scopes: [SCOPES.read],
    gates: { preflight: false, execution: false },
    tool: "atp_get_execution_result",
    arguments: { jobRef: JOB_REF },
    arrange: (h) => {
      h.sinera.getExecutionResultBehaviour = async (jobRef) =>
        job({ jobRef, kind: "CONFIRMED", upstreamCode: "PAID", atomId: ATOM_ID, transactionHash: TX_HASH });
      h.chain.getAtomBehaviour = async (atomId) => ({
        found: true,
        atom: atomFacts({
          atomId,
          state: "FINALIZED",
          terminalOutcome: "RELEASE",
          finalized: true,
          finalizationRoute: "BUYER_COMPLETION_DELEGATE",
          finalizedBy: `0x${"4".repeat(40)}`,
          finalizedAt: "1800000000",
          sellerShareBps: 10000,
        }),
        evidence: {
          source: "ATP_CHAIN_READ",
          chainId: FAKE_PIN.chainId,
          deploymentId: FAKE_PIN.deploymentId,
          protocolVersion: FAKE_PIN.protocolVersion,
          configId: FAKE_PIN.configId,
          blockNumber: "1000000",
          blockHash: `0x${"b".repeat(64)}`,
          blockTimestamp: "1800000100",
          finality: "FINALIZED",
          runtimeVerified: true,
        },
      });
    },
  },
];

export async function renderExample(scenario: ExampleScenario): Promise<Record<string, unknown>> {
  const h = createHarness();
  h.gates.preflight[scenario.application] = scenario.gates.preflight;
  h.gates.execution[scenario.application] = scenario.gates.execution;
  scenario.arrange?.(h);
  const result = await callOnce(h.deps, toolRequest(caller(scenario.application, scenario.scopes)), scenario.tool, scenario.arguments);
  return {
    $comment: "SYNTHETIC EXAMPLE. All identifiers are fake. Generated from a real tools/call by tests/contracts/tools-examples.test.ts.",
    summary: scenario.summary,
    serverSideContext: {
      note: "Selected by the server from the verified token and operator configuration; never from tool arguments.",
      application: scenario.application,
      grantedScopes: [...scenario.scopes],
      operatorGates: { ...scenario.gates },
    },
    request: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: scenario.tool, arguments: scenario.arguments },
    },
    result,
    downstreamCalls: {
      chain: h.chain.calls.length,
      backend: h.sinera.calls.length + h.dashboard.calls.length,
    },
  };
}
