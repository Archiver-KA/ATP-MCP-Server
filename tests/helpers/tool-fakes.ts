/**
 * Counting, deterministic fakes for the tool layer. Every value is clearly
 * synthetic (repeated hex digits); nothing here is a live address, key or
 * deployment. Fakes are strict: an unexpected call is recorded and, unless a
 * behaviour was configured, throws so a test cannot pass by accident.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { InMemoryTransport, createMcpHandler } from "@modelcontextprotocol/server";
import { AtpError } from "../../src/core/errors.ts";
import type {
  ApplicationBackend,
  ApplicationBackends,
  AuditEvent,
  AuditSink,
  BackendCallOptions,
  ChainReader,
  DeploymentPin,
  FeatureGates,
  RateLimiter,
} from "../../src/core/ports.ts";
import type {
  Application,
  AtomFacts,
  AtomObservation,
  AuthenticatedCaller,
  CallerAssertion,
  ChainEvidence,
  JobObservation,
  PreflightObservation,
  SessionBinding,
  SessionFacts,
  SessionObservation,
} from "../../src/core/types.ts";
import { SCOPES } from "../../src/core/types.ts";
import { createAtpMcpServer } from "../../src/tools/index.ts";
import type { ToolDeps, ToolRequest } from "../../src/tools/index.ts";

export const hex = (digit: string, bytes: number): `0x${string}` => `0x${digit.repeat(bytes * 2)}`;

export const FAKE_PIN: DeploymentPin = {
  deploymentId: "synthetic-test-deployment",
  protocolVersion: "2.4.0",
  chainId: 97,
  configId: hex("c", 32),
  atomCore: hex("e", 20),
  delegationManager: hex("d", 20),
};

export const ATOM_ID = hex("a", 32);
export const SESSION_ID = hex("5", 32);
export const TX_HASH = hex("7", 32);
export const JOB_REF = "job-synthetic-0001";
export const SESSION_REF = "session-synthetic-0001";
export const REQUEST_ID = "req-synthetic-0001";
export const CORRELATION_ID = "corr-synthetic-0001";

export function evidence(overrides: Partial<ChainEvidence> = {}): ChainEvidence {
  return {
    source: "ATP_CHAIN_READ",
    chainId: FAKE_PIN.chainId,
    deploymentId: FAKE_PIN.deploymentId,
    protocolVersion: FAKE_PIN.protocolVersion,
    configId: FAKE_PIN.configId,
    blockNumber: "1000000",
    blockHash: hex("b", 32),
    blockTimestamp: "1800000000",
    finality: "FINALIZED",
    runtimeVerified: true,
    ...overrides,
  };
}

export function atomFacts(overrides: Partial<AtomFacts> = {}): AtomFacts {
  return {
    atomId: ATOM_ID,
    state: "ACTIVE",
    terminalOutcome: "NONE",
    configId: FAKE_PIN.configId,
    completionMode: "ROOT_OR_DELEGATE",
    rootBuyer: hex("1", 20),
    rootSeller: hex("2", 20),
    objectRef: hex("3", 32),
    assetId: hex("5", 32),
    quantity: "1",
    disputeOpeningMode: "DISABLED",
    disputeOpened: false,
    finalized: false,
    finalizationRoute: "NONE",
    finalizedBy: null,
    finalizedAt: null,
    sellerShareBps: null,
    ...overrides,
  };
}

export function sessionFacts(overrides: Partial<SessionFacts> = {}): SessionFacts {
  return {
    sessionId: SESSION_ID,
    root: hex("1", 20),
    delegate: hex("4", 20),
    configId: FAKE_PIN.configId,
    settlementToken: hex("6", 20),
    actionMask: "1",
    actions: ["BUY_CREATE_AND_ESCROW"],
    completionModeMask: 2,
    lifetime: "UNTIL_TIMESTAMP",
    validUntil: "1900000000",
    active: true,
    sessionEpoch: "0",
    rootEpoch: "0",
    epochCurrent: true,
    maxPerAtom: "1000000",
    maxPerPeriod: "0",
    lifetimeCap: "0",
    periodSeconds: "0",
    lifetimeSpent: "0",
    maxQuantity: "1",
    minGrossValue: "0",
    profileScope: hex("0", 32),
    counterpartyScope: hex("0", 20),
    objectScope: hex("0", 32),
    assetScope: hex("0", 32),
    ...overrides,
  };
}

export function job(overrides: Partial<JobObservation> = {}): JobObservation {
  return {
    jobRef: JOB_REF,
    action: "PAY",
    kind: "QUEUED",
    upstreamCode: "QUEUED",
    atomId: null,
    transactionHash: null,
    observedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

export function preflight(overrides: Partial<PreflightObservation> = {}): PreflightObservation {
  return {
    jobRef: JOB_REF,
    action: "PAY",
    wouldSucceed: true,
    checks: [{ name: "SESSION_ACTIVE", passed: true, code: "PASSED" }],
    observedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

// ------------------------------------------------------------------ chain

type Behaviour<A extends unknown[], R> = (...args: A) => Promise<R>;

export class CountingChainReader implements ChainReader {
  readonly deployment: DeploymentPin;
  readonly calls: { method: "getAtom" | "getSession"; id: string }[] = [];
  getAtomBehaviour: Behaviour<[`0x${string}`], AtomObservation> = async (atomId) => ({
    found: true,
    atom: atomFacts({ atomId }),
    evidence: evidence(),
  });
  getSessionBehaviour: Behaviour<[`0x${string}`], SessionObservation> = async (sessionId) => ({
    found: true,
    session: sessionFacts({ sessionId }),
    evidence: evidence(),
  });

  constructor(deployment: DeploymentPin = FAKE_PIN) {
    this.deployment = deployment;
  }
  async getAtom(atomId: `0x${string}`): Promise<AtomObservation> {
    this.calls.push({ method: "getAtom", id: atomId });
    return this.getAtomBehaviour(atomId);
  }
  async getSession(sessionId: `0x${string}`): Promise<SessionObservation> {
    this.calls.push({ method: "getSession", id: sessionId });
    return this.getSessionBehaviour(sessionId);
  }
}

// ---------------------------------------------------------------- backend

export type BackendMethod =
  | "resolveSession"
  | "getExecutionAttempt"
  | "simulateAuthorizedAction"
  | "requestAuthorizedExecution"
  | "getExecutionResult";

export interface BackendCall {
  readonly method: BackendMethod;
  readonly caller: CallerAssertion;
  readonly args: unknown;
  readonly options: BackendCallOptions | undefined;
}

export class CountingBackend implements ApplicationBackend {
  readonly application: Application;
  available: boolean;
  readonly calls: BackendCall[] = [];
  resolveSessionBehaviour: Behaviour<[string], SessionBinding> = async (sessionRef) => ({
    sessionRef,
    chainId: FAKE_PIN.chainId,
    sessionId: SESSION_ID,
  });
  getExecutionAttemptBehaviour: Behaviour<[string], JobObservation> = async (jobRef) => job({ jobRef });
  simulateBehaviour: Behaviour<[string], PreflightObservation> = async (jobRef) => preflight({ jobRef });
  requestExecutionBehaviour: Behaviour<[{ jobRef: string; requestId: string }], JobObservation> = async (r) =>
    job({ jobRef: r.jobRef, kind: "QUEUED", upstreamCode: "QUEUED" });
  getExecutionResultBehaviour: Behaviour<[string], JobObservation> = async (jobRef) =>
    job({ jobRef, kind: "SUBMITTED", upstreamCode: "SUBMITTED", transactionHash: TX_HASH });

  constructor(application: Application, available = true) {
    this.application = application;
    this.available = available;
  }
  private record(method: BackendMethod, caller: CallerAssertion, args: unknown, options: BackendCallOptions | undefined): void {
    this.calls.push({ method, caller: { ...caller }, args, options });
    if (!this.available) throw new AtpError("BLOCKED_INTEGRATION", "BACKEND_NOT_CONFIGURED");
  }
  async resolveSession(caller: CallerAssertion, sessionRef: string, options?: BackendCallOptions): Promise<SessionBinding> {
    this.record("resolveSession", caller, sessionRef, options);
    return this.resolveSessionBehaviour(sessionRef);
  }
  async getExecutionAttempt(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<JobObservation> {
    this.record("getExecutionAttempt", caller, jobRef, options);
    return this.getExecutionAttemptBehaviour(jobRef);
  }
  async simulateAuthorizedAction(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<PreflightObservation> {
    this.record("simulateAuthorizedAction", caller, jobRef, options);
    return this.simulateBehaviour(jobRef);
  }
  async requestAuthorizedExecution(
    caller: CallerAssertion,
    request: { readonly jobRef: string; readonly requestId: string },
    options?: BackendCallOptions,
  ): Promise<JobObservation> {
    this.record("requestAuthorizedExecution", caller, { ...request }, options);
    return this.requestExecutionBehaviour({ ...request });
  }
  async getExecutionResult(caller: CallerAssertion, jobRef: string, options?: BackendCallOptions): Promise<JobObservation> {
    this.record("getExecutionResult", caller, jobRef, options);
    return this.getExecutionResultBehaviour(jobRef);
  }
}

// ------------------------------------------------------ gates/limit/audit

export class SwitchGates implements FeatureGates {
  preflight: Record<Application, boolean> = { sinera: false, dashboard: false };
  execution: Record<Application, boolean> = { sinera: false, dashboard: false };
  reads = 0;
  preflightEnabled(application: Application): boolean {
    this.reads += 1;
    return this.preflight[application];
  }
  executionEnabled(application: Application): boolean {
    this.reads += 1;
    return this.execution[application];
  }
}

export class CountingLimiter implements RateLimiter {
  allow = true;
  readonly calls: { key: string; cost: number }[] = [];
  tryConsume(key: string, cost: number): boolean {
    this.calls.push({ key, cost });
    return this.allow;
  }
}

export class RecordingAudit implements AuditSink {
  readonly events: AuditEvent[] = [];
  emit(event: AuditEvent): void {
    this.events.push(event);
  }
}

// ------------------------------------------------------------- harness

export interface Harness {
  readonly deps: ToolDeps;
  readonly chain: CountingChainReader;
  readonly sinera: CountingBackend;
  readonly dashboard: CountingBackend;
  readonly gates: SwitchGates;
  readonly limiter: CountingLimiter;
  readonly audit: RecordingAudit;
  downstreamCalls(): number;
}

export function createHarness(): Harness {
  const chain = new CountingChainReader();
  const sinera = new CountingBackend("sinera");
  const dashboard = new CountingBackend("dashboard");
  const backends: ApplicationBackends = { sinera, dashboard };
  const gates = new SwitchGates();
  const limiter = new CountingLimiter();
  const audit = new RecordingAudit();
  return {
    deps: { chain, backends, gates, rateLimiter: limiter, audit, serverInfo: { name: "atp-mcp-server", version: "0.1.0" } },
    chain,
    sinera,
    dashboard,
    gates,
    limiter,
    audit,
    downstreamCalls: () => chain.calls.length + sinera.calls.length + dashboard.calls.length,
  };
}

export const ALL_SCOPES = [SCOPES.read, SCOPES.preflight, SCOPES.execute] as const;

export function caller(application: Application, scopes: readonly string[] = ALL_SCOPES): AuthenticatedCaller {
  return {
    issuer: "https://issuer.invalid/",
    subject: `subject-${application}`,
    clientId: `client-${application}`,
    application,
    scopes: new Set(scopes),
    expiresAt: 4_000_000_000,
  };
}

export function toolRequest(who: AuthenticatedCaller, signal?: AbortSignal): ToolRequest {
  return { caller: who, correlationId: CORRELATION_ID, signal };
}

export interface Connected {
  readonly client: Client;
  close(): Promise<void>;
}

/** Real SDK client ↔ server over the SDK's linked in-memory transport pair. */
export async function connect(deps: ToolDeps, request: ToolRequest): Promise<Connected> {
  const server = createAtpMcpServer(deps, request);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "atp-tool-tests", version: "0.0.0" });
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/**
 * Real SDK client ↔ createMcpHandler over an injected fetch, negotiated at the
 * 2026-07-28 revision (the modern, stateless era the deployment serves; legacy
 * is rejected). The factory builds a fresh server per HTTP request.
 */
export async function connectModern(deps: ToolDeps, request: ToolRequest): Promise<Connected> {
  const handler = createMcpHandler(() => createAtpMcpServer(deps, request), { legacy: "reject", responseMode: "json" });
  const transport = new StreamableHTTPClientTransport(new URL("http://mcp.test.invalid/mcp"), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client({ name: "atp-tool-tests", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
      await handler.close();
    },
  };
}

/** Connect, run one tools/call, close. Returns the raw CallToolResult. */
export async function callOnce(
  deps: ToolDeps,
  request: ToolRequest,
  name: string,
  args: Record<string, unknown>,
): Promise<Awaited<ReturnType<Client["callTool"]>>> {
  const { client, close } = await connect(deps, request);
  try {
    return await client.callTool({ name, arguments: args });
  } finally {
    await close();
  }
}

export const VALID_ARGS: Record<string, Record<string, unknown>> = {
  atp_get_atom: { chainId: FAKE_PIN.chainId, atomCore: FAKE_PIN.atomCore, atomId: ATOM_ID },
  atp_get_delegation_session: { sessionRef: SESSION_REF },
  atp_get_execution_attempt: { jobRef: JOB_REF },
  atp_simulate_authorized_action: { jobRef: JOB_REF },
  atp_request_authorized_execution: { jobRef: JOB_REF, requestId: REQUEST_ID },
  atp_get_execution_result: { jobRef: JOB_REF },
};

export function structured(result: { structuredContent?: unknown }): Record<string, unknown> {
  const value = result.structuredContent;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("result has no structuredContent object");
  }
  return Object.fromEntries(Object.entries(value));
}

export function errorOf(result: { structuredContent?: unknown; isError?: unknown }): {
  category: unknown;
  reasonCode: unknown;
  retrySafe: unknown;
  correlationId: unknown;
} {
  if (result.isError !== true) throw new Error("expected isError result");
  const content = structured(result);
  const error = content["error"];
  if (typeof error !== "object" || error === null) throw new Error("no error object");
  return {
    category: Reflect.get(error, "category"),
    reasonCode: Reflect.get(error, "reasonCode"),
    retrySafe: Reflect.get(error, "retrySafe"),
    correlationId: Reflect.get(error, "correlationId"),
  };
}
