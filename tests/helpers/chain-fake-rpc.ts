/**
 * In-memory JSON-RPC fake for the chain reader. It serves only what a real
 * BSC node would for the four read methods, ABI-encodes fixture values with
 * viem, reverts with the deployed contracts' custom errors for unknown ids,
 * and records every method it is asked for (including ones it refuses).
 */
import {
  custom,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  keccak256,
  sha256,
  toHex,
  type Transport,
} from "viem";
import { ATOM_CORE_ABI, DELEGATION_MANAGER_ABI } from "../../src/adapters/chain/abi.ts";
import {
  PINNED_DEPLOYMENT,
  PINNED_MODULE_NAMES,
  type ChainDeployment,
  type PinnedModule,
  type PinnedModuleName,
} from "../../src/adapters/chain/deployment.ts";

type Hex = `0x${string}`;

/** Deterministic fixture runtime code per module (NOT the real bytecode). */
export function fixtureCode(name: PinnedModuleName): Hex {
  return toHex(`fixture-runtime:${name}:`.repeat(3));
}

function fixtureModule(name: PinnedModuleName): PinnedModule {
  const code = fixtureCode(name);
  return {
    address: PINNED_DEPLOYMENT.modules[name].address,
    runtimeKeccak256: keccak256(code),
    runtimeSha256: sha256(code),
    runtimeBytes: (code.length - 2) / 2,
  };
}

/** The real pin (addresses, configId, version, chain) with fixture runtime hashes. Verification is unchanged. */
export const TEST_DEPLOYMENT: ChainDeployment = {
  ...PINNED_DEPLOYMENT,
  modules: {
    AtomCore: fixtureModule("AtomCore"),
    DelegationManager: fixtureModule("DelegationManager"),
    IntentValidator: fixtureModule("IntentValidator"),
    ProtocolConfigRegistry: fixtureModule("ProtocolConfigRegistry"),
    ArbitrationCaseManager: fixtureModule("ArbitrationCaseManager"),
  },
};

export const CONFIG_ID = PINNED_DEPLOYMENT.configId;
export const FOREIGN_CONFIG_ID: Hex = `0x${"ab".repeat(32)}`;
export const ZERO32: Hex = `0x${"0".repeat(64)}`;
export const ZERO_ADDR: Hex = `0x${"0".repeat(40)}`;

export const id = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
export const addr = (n: number): Hex => `0x${n.toString(16).padStart(40, "0")}`;

export interface AtomFixture {
  state: number;
  outcome: number;
  configId: Hex;
  completionMode: number;
  rootBuyer: Hex;
  rootSeller: Hex;
  objectRef: Hex;
  assetId: Hex;
  quantity: bigint;
  openingMode: number;
  disputeOpened: boolean;
  openedBy: Hex;
  route: number;
  finalizedBy: Hex;
  sellerShareBps: number;
  decisionHash: Hex;
  finalizedAt: bigint;
}

export function activeAtom(overrides: Partial<AtomFixture> = {}): AtomFixture {
  return {
    state: 2,
    outcome: 0,
    configId: CONFIG_ID,
    completionMode: 1,
    rootBuyer: "0x00000000000000000000000000000000000000b1",
    rootSeller: "0x00000000000000000000000000000000000000c1",
    objectRef: id(0x0b1ec7),
    assetId: id(0xa55e7),
    quantity: 3n,
    openingMode: 2,
    disputeOpened: false,
    openedBy: ZERO_ADDR,
    route: 0,
    finalizedBy: ZERO_ADDR,
    sellerShareBps: 0,
    decisionHash: ZERO32,
    finalizedAt: 0n,
    ...overrides,
  };
}

export interface SessionFixture {
  root: Hex;
  delegate: Hex;
  configId: Hex;
  profileScope: Hex;
  settlementToken: Hex;
  counterpartyScope: Hex;
  objectScope: Hex;
  assetScope: Hex;
  completionModeMask: number;
  actionMask: bigint;
  lifetime: number;
  validUntil: bigint;
  periodSeconds: bigint;
  maxPerAtom: bigint;
  maxPerPeriod: bigint;
  lifetimeCap: bigint;
  maxQuantity: bigint;
  minGrossValue: bigint;
  epoch: bigint;
  active: boolean;
  lifetimeSpent: bigint;
}

export function buyerSession(overrides: Partial<SessionFixture> = {}): SessionFixture {
  return {
    root: "0x00000000000000000000000000000000000000b1",
    delegate: "0x00000000000000000000000000000000000000d1",
    configId: CONFIG_ID,
    profileScope: id(0x9f),
    settlementToken: "0x8800279b4a5528628ef069698169c58b89377809",
    counterpartyScope: "0x00000000000000000000000000000000000000c1",
    objectScope: ZERO32,
    assetScope: ZERO32,
    completionModeMask: 0b011,
    actionMask: 1n | 8n | 16n,
    lifetime: 2,
    validUntil: 0n,
    periodSeconds: 86_400n,
    maxPerAtom: 5_000_000n,
    maxPerPeriod: 20_000_000n,
    lifetimeCap: 0n,
    maxQuantity: 10n,
    minGrossValue: 0n,
    epoch: 4n,
    active: true,
    lifetimeSpent: 1_250_000n,
    ...overrides,
  };
}

export interface CallLogEntry {
  readonly method: string;
  readonly params: readonly unknown[];
}

export type MethodHook = (params: readonly unknown[], callIndex: number) => Promise<unknown> | unknown;

export interface FakeChain {
  readonly transport: Transport;
  readonly log: CallLogEntry[];
  chainId: number;
  block: { number: bigint; hash: Hex; timestamp: bigint };
  /** Hash served by eth_getBlockByNumber(<number>); defaults to the finalized block's hash. */
  hashByNumber: Map<bigint, Hex>;
  code: Map<string, Hex>;
  atoms: Map<string, AtomFixture>;
  sessions: Map<string, SessionFixture>;
  rootEpochs: Map<string, bigint>;
  coreVersion: string;
  managerVersion: string;
  /** Replaces the handler of one method entirely (used for failure injection). */
  hooks: Map<string, MethodHook>;
  /** Replaces the encoded result of one contract function (raw words / reverts). */
  callOverrides: Map<string, () => Hex | { revert: Hex }>;
  methods(): string[];
  count(method: string): number;
  /** Wall clock (ms) 5 s after the finalized block. */
  nowMs(): number;
}

function isHexString(value: string): value is Hex {
  return /^0x(?:[0-9a-f]{2})*$/.test(value);
}

/** Every fake created in this worker, so a file can assert on all of them at once. */
export const ALL_FAKES: FakeChain[] = [];

const rpcError = (code: number, message: string, data?: Hex): Error & { code: number; data?: Hex } =>
  Object.assign(new Error(message), data === undefined ? { code } : { code, data });

export function createFakeChain(): FakeChain {
  const log: CallLogEntry[] = [];
  const counter = new Map<string, number>();
  const fake: FakeChain = {
    transport: custom({ request: ({ method, params }) => handle(method, Array.isArray(params) ? params : []) }),
    log,
    chainId: 97,
    block: {
      number: 70_000_000n,
      hash: `0x${"1f".repeat(32)}`,
      timestamp: 1_794_500_000n,
    },
    hashByNumber: new Map(),
    code: new Map(
      PINNED_MODULE_NAMES.map((name) => [TEST_DEPLOYMENT.modules[name].address, fixtureCode(name)]),
    ),
    atoms: new Map(),
    sessions: new Map(),
    rootEpochs: new Map(),
    coreVersion: "2.4.0",
    managerVersion: "2.4.0",
    hooks: new Map(),
    callOverrides: new Map(),
    methods: () => log.map((e) => e.method),
    count: (method) => log.filter((e) => e.method === method).length,
    nowMs: () => Number(fake.block.timestamp) * 1000 + 5_000,
  };

  function blockJson(number: bigint, hash: Hex) {
    return {
      number: toHex(number),
      hash,
      parentHash: `0x${"0e".repeat(32)}`,
      timestamp: toHex(fake.block.timestamp),
      transactions: [],
    };
  }

  function atomCall(data: Hex): Hex {
    const decoded = decodeFunctionData({ abi: ATOM_CORE_ABI, data });
    const override = fake.callOverrides.get(`AtomCore.${decoded.functionName}`);
    if (override !== undefined) {
      const v = override();
      if (typeof v === "object") throw rpcError(3, "execution reverted", v.revert);
      return v;
    }
    if (decoded.functionName === "protocolVersion") {
      return encodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "protocolVersion", result: fake.coreVersion });
    }
    const atomId = decoded.args[0];
    const atom = fake.atoms.get(atomId);
    if (atom === undefined) {
      throw rpcError(3, "execution reverted", encodeErrorResult({ abi: ATOM_CORE_ABI, errorName: "AtomNotFound", args: [atomId] }));
    }
    if (decoded.functionName === "atomStatus") {
      return encodeFunctionResult({
        abi: ATOM_CORE_ABI,
        functionName: "atomStatus",
        result: [atom.state, atom.outcome, atom.configId, atom.completionMode],
      });
    }
    return encodeFunctionResult({
      abi: ATOM_CORE_ABI,
      functionName: "receiptData",
      result: {
        atomId,
        configId: atom.configId,
        rootBuyer: atom.rootBuyer,
        rootSeller: atom.rootSeller,
        objectRef: atom.objectRef,
        assetId: atom.assetId,
        quantity: atom.quantity,
        openingMode: atom.openingMode,
        disputeOpened: atom.disputeOpened,
        openedBy: atom.openedBy,
        route: atom.route,
        finalizedBy: atom.finalizedBy,
        outcome: atom.outcome,
        sellerShareBps: atom.sellerShareBps,
        decisionHash: atom.decisionHash,
        evidenceHash: ZERO32,
        resolutionId: ZERO32,
        caseNonce: 0n,
        finalizedAt: atom.finalizedAt,
        caseTraceSequence: 0n,
        caseTraceRoot: ZERO32,
        finalized: atom.state === 4,
      },
    });
  }

  function managerCall(data: Hex): Hex {
    const decoded = decodeFunctionData({ abi: DELEGATION_MANAGER_ABI, data });
    const override = fake.callOverrides.get(`DelegationManager.${decoded.functionName}`);
    if (override !== undefined) {
      const v = override();
      if (typeof v === "object") throw rpcError(3, "execution reverted", v.revert);
      return v;
    }
    const abi = DELEGATION_MANAGER_ABI;
    switch (decoded.functionName) {
      case "protocolVersion":
        return encodeFunctionResult({ abi, functionName: "protocolVersion", result: fake.managerVersion });
      case "rootEpoch":
        return encodeFunctionResult({
          abi,
          functionName: "rootEpoch",
          result: fake.rootEpochs.get(decoded.args[0].toLowerCase()) ?? 0n,
        });
      default:
        break;
    }
    const sessionId = decoded.args[0];
    const s = fake.sessions.get(sessionId);
    const unknown = () =>
      rpcError(3, "execution reverted", encodeErrorResult({ abi, errorName: "SessionUnknown", args: [sessionId] }));
    switch (decoded.functionName) {
      case "isSessionActive":
        return encodeFunctionResult({ abi, functionName: "isSessionActive", result: s?.active ?? false });
      case "lifetimeSpent":
        return encodeFunctionResult({ abi, functionName: "lifetimeSpent", result: s?.lifetimeSpent ?? 0n });
      case "sessionEpoch":
        if (s === undefined) throw unknown();
        return encodeFunctionResult({ abi, functionName: "sessionEpoch", result: s.epoch });
      case "sessionTerms":
        if (s === undefined) throw unknown();
        return encodeFunctionResult({
          abi,
          functionName: "sessionTerms",
          result: {
            root: s.root,
            delegate: s.delegate,
            configId: s.configId,
            profileScope: s.profileScope,
            settlementToken: s.settlementToken,
            counterpartyScope: s.counterpartyScope,
            objectScope: s.objectScope,
            assetScope: s.assetScope,
            commercialPolicyScope: id(0xc0),
            assetPolicyScope: ZERO32,
            resolutionPolicyScope: id(0x7e),
            completionModeMask: s.completionModeMask,
            minAcceptanceWindow: 60n,
            maxAcceptanceWindow: 86_400n,
            minReacceptanceWindow: 60n,
            maxReacceptanceWindow: 86_400n,
            minExecutionDuration: 60n,
            maxExecutionDuration: 604_800n,
            minChallengeWindow: 60n,
            maxChallengeWindow: 604_800n,
            actionMask: s.actionMask,
            lifetime: s.lifetime,
            validUntil: s.validUntil,
            periodSeconds: s.periodSeconds,
            maxPerAtom: s.maxPerAtom,
            maxPerPeriod: s.maxPerPeriod,
            lifetimeCap: s.lifetimeCap,
            maxQuantity: s.maxQuantity,
            minGrossValue: s.minGrossValue,
            minUnitPrice: 0n,
            maxUnitPrice: 2_000_000n,
          },
        });
    }
  }

  async function handle(method: string, params: readonly unknown[]): Promise<unknown> {
    const index = counter.get(method) ?? 0;
    counter.set(method, index + 1);
    log.push({ method, params });
    const hook = fake.hooks.get(method);
    if (hook !== undefined) return hook(params, index);
    switch (method) {
      case "eth_chainId":
        return toHex(fake.chainId);
      case "eth_getBlockByNumber": {
        const tag = params[0];
        if (tag === "finalized") return blockJson(fake.block.number, fake.block.hash);
        if (typeof tag === "string" && /^0x[0-9a-f]+$/.test(tag)) {
          const n = BigInt(tag);
          if (n > fake.block.number + 100n) return null;
          return blockJson(n, fake.hashByNumber.get(n) ?? fake.block.hash);
        }
        throw rpcError(-32602, "invalid block tag");
      }
      case "eth_getCode": {
        const address = String(params[0]).toLowerCase();
        return fake.code.get(address) ?? "0x";
      }
      case "eth_call": {
        const call = params[0];
        if (typeof call !== "object" || call === null || !("to" in call) || !("data" in call)) {
          throw rpcError(-32602, "invalid call");
        }
        const to = String(call.to).toLowerCase();
        const data = String(call.data);
        if (!isHexString(data)) throw rpcError(-32602, "invalid data");
        if (to === TEST_DEPLOYMENT.atomCore) return atomCall(data);
        if (to === TEST_DEPLOYMENT.delegationManager) return managerCall(data);
        return "0x";
      }
      default:
        throw rpcError(-32601, "method not found");
    }
  }

  ALL_FAKES.push(fake);
  return fake;
}

/** Every state-changing / signing JSON-RPC method family. The reader must never emit any of them. */
export const FORBIDDEN_METHOD_RE = /^(eth_sendRawTransaction|eth_sendTransaction|eth_sign.*|personal_.*|eth_signTypedData.*|wallet_.*|eth_accounts|eth_requestAccounts)$/;
