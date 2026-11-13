/**
 * Canonical, read-only ATP 2.4.0 chain reader (ChainReader port).
 *
 * Per read, in this order:
 *  1. fetch the RPC "finalized" block (number, hash, timestamp) and eth_chainId;
 *  2. refuse a stale (older than maxFinalizedAgeSec) or future-dated block: STALE_STATE;
 *  3. refuse any chain other than the pin: UNSUPPORTED_DEPLOYMENT;
 *  4. verify, AT THAT BLOCK NUMBER, the complete runtime code of every contract
 *     the read executes (length + keccak256 + SHA-256): UNSUPPORTED_DEPLOYMENT;
 *  5. perform every eth_call at that same block number, decode strictly and
 *     re-encode canonically, then re-read the block header by number and
 *     require the identical hash (else STALE_STATE: the observation block was
 *     replaced).
 *
 * Code-hash cache: a verification result is reused only for the identical
 * (block number, block hash, address) triple, bounded to CODE_CACHE_LIMIT
 * entries. Code at a fixed block is immutable, so this never hides an
 * upgrade/selfdestruct: every new finalized block is verified afresh.
 *
 * Not-found semantics come from the deployed source (see PROVENANCE): AtomCore
 * atomStatus/receiptData revert `AtomNotFound(atomId)` and DelegationManager
 * sessionTerms/sessionEpoch revert `SessionUnknown(sessionId)` for an unknown
 * id. Only that exact, canonically encoded custom error with the queried id is
 * "not found"; every other revert or anomaly fails closed.
 *
 * No write, signing, simulation, log scanning, multicall or caller-chosen
 * target exists here; CCIP-read is impossible because viem's call action is
 * never used (calls are encoded/decoded locally and sent as raw eth_call).
 */
import {
  decodeErrorResult,
  decodeFunctionResult,
  encodeErrorResult,
  encodeFunctionData,
  encodeFunctionResult,
  keccak256,
  sha256,
  type Transport,
} from "viem";
import { AtpError } from "../../core/errors.ts";
import type { ChainReader } from "../../core/ports.ts";
import {
  ATOM_STATES,
  COMPLETION_MODES,
  DELEGATION_LIFETIMES,
  DISPUTE_OPENING_MODES,
  FINALIZATION_ROUTES,
  SESSION_ACTION_BITS,
  SESSION_ACTIONS,
  TERMINAL_OUTCOMES,
  type Address,
  type AtomFacts,
  type AtomObservation,
  type ChainEvidence,
  type Hex32,
  type SessionAction,
  type SessionFacts,
  type SessionObservation,
} from "../../core/types.ts";
import { ATOM_CORE_ABI, DELEGATION_MANAGER_ABI } from "./abi.ts";
import {
  ATOM_READ_MODULES,
  PINNED_DEPLOYMENT,
  SESSION_READ_MODULES,
  assertValidDeployment,
  type ChainDeployment,
  type PinnedModuleName,
} from "./deployment.ts";
import {
  RpcRevert,
  bindTransport,
  createHttpReadTransport,
  createRpc,
  describeError,
  openReadScope,
  type RpcRequest,
} from "./rpc.ts";

export interface ViemChainReaderOptions {
  /** Operator configuration only (https, no userinfo). Never tool input. Exactly one of rpcUrl / transport. */
  readonly rpcUrl?: string;
  /** Injected viem transport (tests, or an operator-built transport). Exactly one of rpcUrl / transport. */
  readonly transport?: Transport;
  /**
   * Maximum age of the RPC "finalized" block, seconds. Default 120 (the
   * sinera-delegate-chain reference). BSC fast finality normally finalizes
   * within a few blocks (seconds), so 120 s tolerates RPC lag without serving
   * minutes-old state. Allowed 5..900.
   */
  readonly maxFinalizedAgeSec?: number;
  /** Deadline for one whole logical read (all RPC calls). Default 10000 ms. Allowed 100..60000. */
  readonly timeoutMs?: number;
  /** Wall clock in epoch milliseconds. Default Date.now. */
  readonly now?: () => number;
  /** Deployment pin. Defaults to PINNED_DEPLOYMENT; injectable so tests can pin fixture bytecode. */
  readonly deployment?: ChainDeployment;
}

export const DEFAULT_MAX_FINALIZED_AGE_SEC = 120;
export const DEFAULT_TIMEOUT_MS = 10_000;
/** Same bound as the reference: a finalized block more than 30 s in the future means a broken clock or RPC. */
export const MAX_FUTURE_SKEW_SEC = 30n;
const CODE_CACHE_LIMIT = 64;

const ID_RE = /^0x[0-9a-f]{64}$/;
const HEX_DATA_RE = /^0x(?:[0-9a-f]{2})*$/;
const QUANTITY_RE = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const UINT64_MAX = (1n << 64n) - 1n;
const BPS_DENOMINATOR = 10_000;
/** Completion-mode mask bits are indexed by CompletionMode ordinal (DelegationManager._completionBit). */
const ALL_COMPLETION_MODE_BITS = (1 << COMPLETION_MODES.length) - 1;
const ALL_ACTION_BITS = Object.values(SESSION_ACTION_BITS).reduce((a, b) => a | b, 0n);

type Hex = `0x${string}`;

interface BlockRef {
  readonly number: bigint;
  readonly hash: Hex32;
  readonly timestamp: bigint;
}

// ------------------------------------------------------------------ errors

const malformed = (what: string): AtpError =>
  new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_MALFORMED", { retrySafe: true, internalDetail: what });
const inconsistent = (what: string): AtpError =>
  new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INCONSISTENT", { retrySafe: true, internalDetail: what });
const unsupported = (reason: string, what?: string): AtpError =>
  new AtpError("UNSUPPORTED_DEPLOYMENT", reason, what === undefined ? {} : { internalDetail: what });

function isHex(value: unknown): value is Hex {
  return typeof value === "string" && HEX_DATA_RE.test(value);
}

function isHex32(value: string): value is Hex32 {
  return ID_RE.test(value);
}

function isAddress(value: string): value is Address {
  return /^0x[0-9a-f]{40}$/.test(value);
}

function lowerAddress(value: string, field: string): Address {
  const v = value.toLowerCase();
  if (!isAddress(v)) throw malformed(field);
  return v;
}

function lowerHex32(value: string, field: string): Hex32 {
  const v = value.toLowerCase();
  if (!isHex32(v)) throw malformed(field);
  return v;
}

function ordinal<T>(values: readonly T[], raw: number, reason: string): T {
  const v = Number.isInteger(raw) ? values[raw] : undefined;
  if (v === undefined) throw unsupported(reason, `ordinal ${String(raw)}`);
  return v;
}

function quantity(value: unknown, field: string): bigint {
  if (typeof value !== "string") throw malformed(field);
  const v = value.toLowerCase();
  if (!QUANTITY_RE.test(v)) throw malformed(field);
  return BigInt(v);
}

function parseBlock(raw: unknown, field: string): BlockRef {
  if (typeof raw !== "object" || raw === null) throw malformed(`${field}:absent`);
  const number = "number" in raw ? raw.number : undefined;
  const hash = "hash" in raw ? raw.hash : undefined;
  const timestamp = "timestamp" in raw ? raw.timestamp : undefined;
  if (typeof hash !== "string") throw malformed(`${field}:hash`);
  return {
    number: quantity(number, `${field}:number`),
    hash: lowerHex32(hash, `${field}:hash`),
    timestamp: quantity(timestamp, `${field}:timestamp`),
  };
}

function validateOptions(options: ViemChainReaderOptions): {
  maxAge: bigint;
  timeoutMs: number;
  now: () => number;
  deployment: ChainDeployment;
} {
  const maxAge = options.maxFinalizedAgeSec ?? DEFAULT_MAX_FINALIZED_AGE_SEC;
  if (!Number.isSafeInteger(maxAge) || maxAge < 5 || maxAge > 900) {
    throw new Error("chain reader: maxFinalizedAgeSec must be an integer in 5..900");
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new Error("chain reader: timeoutMs must be an integer in 100..60000");
  }
  const deployment = options.deployment ?? PINNED_DEPLOYMENT;
  assertValidDeployment(deployment);
  return { maxAge: BigInt(maxAge), timeoutMs, now: options.now ?? Date.now, deployment };
}

// ------------------------------------------------------------------ reader

export function createViemChainReader(options: ViemChainReaderOptions): ChainReader {
  const { maxAge, timeoutMs, now, deployment } = validateOptions(options);
  if ((options.rpcUrl === undefined) === (options.transport === undefined)) {
    throw new Error("chain reader: configure exactly one of rpcUrl or transport");
  }
  const transport = options.rpcUrl !== undefined ? createHttpReadTransport(options.rpcUrl, timeoutMs) : options.transport;
  if (transport === undefined) throw new Error("chain reader: transport missing");
  const secrets = options.rpcUrl !== undefined ? [options.rpcUrl, new URL(options.rpcUrl).host] : [];
  const rpcFor = createRpc(bindTransport(transport, timeoutMs), secrets);

  const verifiedCode = new Map<string, true>();

  function evidence(block: BlockRef): ChainEvidence {
    return {
      source: "ATP_CHAIN_READ",
      chainId: deployment.chainId,
      deploymentId: deployment.deploymentId,
      protocolVersion: deployment.protocolVersion,
      configId: deployment.configId,
      blockNumber: block.number.toString(),
      blockHash: block.hash,
      blockTimestamp: block.timestamp.toString(),
      finality: "FINALIZED",
      runtimeVerified: true,
    };
  }

  async function verifyModule(rpc: RpcRequest, block: BlockRef, name: PinnedModuleName): Promise<void> {
    const pin = deployment.modules[name];
    const key = `${block.number.toString()}:${block.hash}:${pin.address}`;
    if (verifiedCode.has(key)) return;
    const raw = await rpc("eth_getCode", [pin.address, `0x${block.number.toString(16)}`]);
    if (typeof raw !== "string") throw malformed(`eth_getCode:${name}`);
    const code = raw.toLowerCase();
    if (!isHex(code)) throw malformed(`eth_getCode:${name}`);
    if (code === "0x") throw unsupported("RUNTIME_CODE_ABSENT", name);
    const length = (code.length - 2) / 2;
    if (length !== pin.runtimeBytes || keccak256(code) !== pin.runtimeKeccak256 || sha256(code) !== pin.runtimeSha256) {
      throw unsupported("RUNTIME_HASH_MISMATCH", name);
    }
    if (verifiedCode.size >= CODE_CACHE_LIMIT) {
      const oldest = verifiedCode.keys().next();
      if (oldest.done !== true) verifiedCode.delete(oldest.value);
    }
    verifiedCode.set(key, true);
  }

  async function finalizedContext(rpc: RpcRequest, modules: readonly PinnedModuleName[]): Promise<BlockRef> {
    const [rawBlock, rawChainId] = await Promise.all([
      rpc("eth_getBlockByNumber", ["finalized", false]),
      rpc("eth_chainId", []),
    ]);
    if (rawBlock === null) throw new AtpError("DEPENDENCY_UNAVAILABLE", "FINALIZED_BLOCK_UNAVAILABLE", { retrySafe: true });
    const block = parseBlock(rawBlock, "finalized");
    const nowSec = BigInt(Math.floor(now() / 1000));
    if (nowSec - block.timestamp > maxAge) {
      throw new AtpError("STALE_STATE", "FINALIZED_BLOCK_STALE", {
        retrySafe: true,
        internalDetail: `age ${(nowSec - block.timestamp).toString()}s`,
      });
    }
    if (block.timestamp - nowSec > MAX_FUTURE_SKEW_SEC) {
      throw new AtpError("STALE_STATE", "FINALIZED_BLOCK_IN_FUTURE", { retrySafe: true });
    }
    if (quantity(rawChainId, "eth_chainId") !== BigInt(deployment.chainId)) {
      throw unsupported("CHAIN_ID_MISMATCH");
    }
    await Promise.all(modules.map((m) => verifyModule(rpc, block, m)));
    return block;
  }

  async function confirmBlock(rpc: RpcRequest, block: BlockRef): Promise<void> {
    const raw = await rpc("eth_getBlockByNumber", [`0x${block.number.toString(16)}`, false]);
    if (raw === null) throw new AtpError("STALE_STATE", "OBSERVATION_BLOCK_REPLACED", { retrySafe: true });
    const again = parseBlock(raw, "confirm");
    if (again.number !== block.number) throw malformed("confirm:number");
    if (again.hash !== block.hash) {
      throw new AtpError("STALE_STATE", "OBSERVATION_BLOCK_REPLACED", { retrySafe: true });
    }
  }

  async function ethCall(rpc: RpcRequest, to: Address, data: Hex, block: BlockRef): Promise<Hex | RpcRevert> {
    const raw = await rpc("eth_call", [{ to, data }, `0x${block.number.toString(16)}`]);
    if (raw instanceof RpcRevert) return raw;
    if (typeof raw !== "string") throw malformed("eth_call:result");
    const result = raw.toLowerCase();
    if (!isHex(result)) throw malformed("eth_call:result");
    return result;
  }

  /** Decodes, then re-encodes and requires byte equality (rejects dirty padding, out-of-range words, trailing data). */
  function canonical<T>(fn: string, decode: () => T, encode: (value: T) => Hex, data: Hex): T {
    let value: T;
    try {
      value = decode();
    } catch (error) {
      throw malformed(`${fn}:decode:${describeError(error)}`);
    }
    let again: Hex;
    try {
      again = encode(value);
    } catch (error) {
      throw malformed(`${fn}:reencode:${describeError(error)}`);
    }
    if (again.toLowerCase() !== data) throw malformed(`${fn}:noncanonical`);
    return value;
  }

  function atomNotFound(revert: RpcRevert, atomId: Hex32): boolean {
    try {
      const decoded = decodeErrorResult({ abi: ATOM_CORE_ABI, data: revert.data });
      if (decoded.errorName !== "AtomNotFound") return false;
      const again = encodeErrorResult({ abi: ATOM_CORE_ABI, errorName: "AtomNotFound", args: decoded.args });
      return decoded.args[0].toLowerCase() === atomId && again.toLowerCase() === revert.data;
    } catch {
      return false;
    }
  }

  function sessionUnknown(revert: RpcRevert, sessionId: Hex32): boolean {
    try {
      const decoded = decodeErrorResult({ abi: DELEGATION_MANAGER_ABI, data: revert.data });
      if (decoded.errorName !== "SessionUnknown") return false;
      const again = encodeErrorResult({ abi: DELEGATION_MANAGER_ABI, errorName: "SessionUnknown", args: decoded.args });
      return decoded.args[0].toLowerCase() === sessionId && again.toLowerCase() === revert.data;
    } catch {
      return false;
    }
  }

  const unexpectedRevert = (fn: string): AtpError =>
    new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_UNEXPECTED_REVERT", { retrySafe: true, internalDetail: fn });

  function checkVersion(raw: Hex | RpcRevert, abi: typeof ATOM_CORE_ABI | typeof DELEGATION_MANAGER_ABI): void {
    if (raw instanceof RpcRevert) throw unexpectedRevert("protocolVersion");
    const version =
      abi === ATOM_CORE_ABI
        ? canonical(
            "protocolVersion",
            () => decodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "protocolVersion", data: raw }),
            (v) => encodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "protocolVersion", result: v }),
            raw,
          )
        : canonical(
            "protocolVersion",
            () => decodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "protocolVersion", data: raw }),
            (v) => encodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "protocolVersion", result: v }),
            raw,
          );
    if (version !== deployment.protocolVersion) throw unsupported("PROTOCOL_VERSION_MISMATCH");
  }

  async function withScope<T>(signal: AbortSignal | undefined, body: (rpc: RpcRequest) => Promise<T>): Promise<T> {
    const scope = openReadScope(timeoutMs, signal);
    try {
      if (scope.signal.aborted) throw new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_READ_ABORTED", { retrySafe: true });
      return await body(rpcFor(scope));
    } catch (error) {
      if (error instanceof AtpError) throw error;
      // Not proven to be a pure dependency failure (e.g. a defect here): never retry-safe.
      throw new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INTERNAL", { internalDetail: describeError(error, secrets) });
    } finally {
      scope.dispose();
    }
  }

  function requireId(value: unknown, field: string): Hex32 {
    if (typeof value !== "string" || !isHex32(value)) {
      throw new AtpError("INVALID_INPUT", field === "atomId" ? "ATOM_ID_INVALID" : "SESSION_ID_INVALID");
    }
    return value;
  }

  // ---------------------------------------------------------------- Atom

  async function getAtom(atomIdInput: Hex32, signal?: AbortSignal): Promise<AtomObservation> {
    const atomId = requireId(atomIdInput, "atomId");
    return withScope(signal, async (rpc) => {
      const core = deployment.modules.AtomCore.address;
      const block = await finalizedContext(rpc, ATOM_READ_MODULES);
      const [versionRaw, statusRaw] = await Promise.all([
        ethCall(rpc, core, encodeFunctionData({ abi: ATOM_CORE_ABI, functionName: "protocolVersion" }), block),
        ethCall(rpc, core, encodeFunctionData({ abi: ATOM_CORE_ABI, functionName: "atomStatus", args: [atomId] }), block),
      ]);
      checkVersion(versionRaw, ATOM_CORE_ABI);
      const receiptCall = encodeFunctionData({ abi: ATOM_CORE_ABI, functionName: "receiptData", args: [atomId] });

      if (statusRaw instanceof RpcRevert) {
        if (!atomNotFound(statusRaw, atomId)) throw unexpectedRevert("atomStatus");
        const receiptRaw = await ethCall(rpc, core, receiptCall, block);
        if (!(receiptRaw instanceof RpcRevert) || !atomNotFound(receiptRaw, atomId)) {
          throw inconsistent("atomStatus not found but receiptData differs");
        }
        await confirmBlock(rpc, block);
        return { found: false, atomId, evidence: evidence(block) };
      }

      const [stateRaw, outcomeRaw, statusConfigRaw, completionRaw] = canonical(
        "atomStatus",
        () => decodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "atomStatus", data: statusRaw }),
        (v) => encodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "atomStatus", result: v }),
        statusRaw,
      );
      const configId = lowerHex32(statusConfigRaw, "atomStatus.configId");
      if (configId !== deployment.configId) throw unsupported("ATOM_CONFIG_NOT_PINNED");
      const state = ordinal(ATOM_STATES, stateRaw, "UNKNOWN_ATOM_STATE");
      const terminalOutcome = ordinal(TERMINAL_OUTCOMES, outcomeRaw, "UNKNOWN_TERMINAL_OUTCOME");
      const completionMode = ordinal(COMPLETION_MODES, completionRaw, "UNKNOWN_COMPLETION_MODE");

      const receiptRaw = await ethCall(rpc, core, receiptCall, block);
      if (receiptRaw instanceof RpcRevert) throw unexpectedRevert("receiptData");
      const r = canonical(
        "receiptData",
        () => decodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "receiptData", data: receiptRaw }),
        (v) => encodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "receiptData", result: v }),
        receiptRaw,
      );
      const disputeOpeningMode = ordinal(DISPUTE_OPENING_MODES, r.openingMode, "UNKNOWN_DISPUTE_OPENING_MODE");
      const finalizationRoute = ordinal(FINALIZATION_ROUTES, r.route, "UNKNOWN_FINALIZATION_ROUTE");
      const receiptOutcome = ordinal(TERMINAL_OUTCOMES, r.outcome, "UNKNOWN_TERMINAL_OUTCOME");

      const finalized = state === "FINALIZED";
      const rootBuyer = lowerAddress(r.rootBuyer, "rootBuyer");
      const rootSeller = lowerAddress(r.rootSeller, "rootSeller");
      const finalizedBy = lowerAddress(r.finalizedBy, "finalizedBy");
      if (lowerHex32(r.atomId, "receipt.atomId") !== atomId) throw inconsistent("receipt.atomId");
      if (lowerHex32(r.configId, "receipt.configId") !== configId) throw inconsistent("receipt.configId");
      if (receiptOutcome !== terminalOutcome) throw inconsistent("receipt.outcome");
      if (r.finalized !== finalized) throw inconsistent("receipt.finalized");
      if (rootBuyer === ZERO_ADDRESS || rootSeller === ZERO_ADDRESS) throw inconsistent("zero root on existing Atom");
      if (r.finalizedAt > UINT64_MAX || r.sellerShareBps > BPS_DENOMINATOR) throw malformed("receipt range");
      if (finalized) {
        if (terminalOutcome === "NONE" || finalizationRoute === "NONE") throw inconsistent("finalized without outcome/route");
        if (finalizedBy === ZERO_ADDRESS || r.finalizedAt === 0n) throw inconsistent("finalized without finalizer/time");
      } else if (
        terminalOutcome !== "NONE" ||
        finalizationRoute !== "NONE" ||
        finalizedBy !== ZERO_ADDRESS ||
        r.finalizedAt !== 0n ||
        r.sellerShareBps !== 0
      ) {
        throw inconsistent("finalization fields set on a non-finalized Atom");
      }
      if (r.disputeOpened && disputeOpeningMode !== "EITHER_ROOT") throw inconsistent("dispute opened under non-opening mode");

      const atom: AtomFacts = {
        atomId,
        state,
        terminalOutcome,
        configId,
        completionMode,
        rootBuyer,
        rootSeller,
        objectRef: lowerHex32(r.objectRef, "objectRef"),
        // bytes32 on-chain; reported as the equivalent uint256 decimal string (core type UintString).
        assetId: BigInt(lowerHex32(r.assetId, "assetId")).toString(),
        quantity: r.quantity.toString(),
        disputeOpeningMode,
        disputeOpened: r.disputeOpened,
        finalized,
        finalizationRoute,
        finalizedBy: finalized ? finalizedBy : null,
        finalizedAt: finalized ? r.finalizedAt.toString() : null,
        sellerShareBps: finalized ? r.sellerShareBps : null,
      };
      await confirmBlock(rpc, block);
      return { found: true, atom, evidence: evidence(block) };
    });
  }

  // ------------------------------------------------------------- Session

  async function getSession(sessionIdInput: Hex32, signal?: AbortSignal): Promise<SessionObservation> {
    const sessionId = requireId(sessionIdInput, "sessionId");
    return withScope(signal, async (rpc) => {
      const dm = deployment.modules.DelegationManager.address;
      const block = await finalizedContext(rpc, SESSION_READ_MODULES);
      const call = (data: Hex): Promise<Hex | RpcRevert> => ethCall(rpc, dm, data, block);
      const [versionRaw, termsRaw, epochRaw, activeRaw, spentRaw] = await Promise.all([
        call(encodeFunctionData({ abi: DELEGATION_MANAGER_ABI, functionName: "protocolVersion" })),
        call(encodeFunctionData({ abi: DELEGATION_MANAGER_ABI, functionName: "sessionTerms", args: [sessionId] })),
        call(encodeFunctionData({ abi: DELEGATION_MANAGER_ABI, functionName: "sessionEpoch", args: [sessionId] })),
        call(encodeFunctionData({ abi: DELEGATION_MANAGER_ABI, functionName: "isSessionActive", args: [sessionId] })),
        call(encodeFunctionData({ abi: DELEGATION_MANAGER_ABI, functionName: "lifetimeSpent", args: [sessionId] })),
      ]);
      checkVersion(versionRaw, DELEGATION_MANAGER_ABI);
      if (activeRaw instanceof RpcRevert) throw unexpectedRevert("isSessionActive");
      if (spentRaw instanceof RpcRevert) throw unexpectedRevert("lifetimeSpent");
      const active = canonical(
        "isSessionActive",
        () => decodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "isSessionActive", data: activeRaw }),
        (v) => encodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "isSessionActive", result: v }),
        activeRaw,
      );
      const lifetimeSpent = canonical(
        "lifetimeSpent",
        () => decodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "lifetimeSpent", data: spentRaw }),
        (v) => encodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "lifetimeSpent", result: v }),
        spentRaw,
      );

      if (termsRaw instanceof RpcRevert) {
        if (!sessionUnknown(termsRaw, sessionId)) throw unexpectedRevert("sessionTerms");
        if (!(epochRaw instanceof RpcRevert) || !sessionUnknown(epochRaw, sessionId) || active || lifetimeSpent !== 0n) {
          throw inconsistent("sessionTerms unknown but other getters disagree");
        }
        await confirmBlock(rpc, block);
        return { found: false, sessionId, evidence: evidence(block) };
      }
      if (epochRaw instanceof RpcRevert) throw inconsistent("sessionEpoch reverted for existing session");

      const t = canonical(
        "sessionTerms",
        () => decodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "sessionTerms", data: termsRaw }),
        (v) => encodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "sessionTerms", result: v }),
        termsRaw,
      );
      const sessionEpoch = canonical(
        "sessionEpoch",
        () => decodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "sessionEpoch", data: epochRaw }),
        (v) => encodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "sessionEpoch", result: v }),
        epochRaw,
      );
      const root = lowerAddress(t.root, "root");
      const delegate = lowerAddress(t.delegate, "delegate");
      const settlementToken = lowerAddress(t.settlementToken, "settlementToken");
      if (root === ZERO_ADDRESS || delegate === ZERO_ADDRESS || settlementToken === ZERO_ADDRESS) {
        throw inconsistent("zero root/delegate/token on existing session");
      }
      const configId = lowerHex32(t.configId, "configId");
      if (configId !== deployment.configId) throw unsupported("SESSION_CONFIG_NOT_PINNED");

      if (t.actionMask === 0n) throw unsupported("SESSION_ACTION_MASK_EMPTY");
      if ((t.actionMask & ~ALL_ACTION_BITS) !== 0n) throw unsupported("UNKNOWN_SESSION_ACTION_BIT");
      const actions: SessionAction[] = SESSION_ACTIONS.filter((a) => (t.actionMask & SESSION_ACTION_BITS[a]) !== 0n);
      if (t.completionModeMask === 0 || (t.completionModeMask & ~ALL_COMPLETION_MODE_BITS) !== 0) {
        throw unsupported("UNKNOWN_COMPLETION_MODE_BIT");
      }
      const lifetime = ordinal(DELEGATION_LIFETIMES, t.lifetime, "UNKNOWN_DELEGATION_LIFETIME");
      if (t.validUntil > UINT64_MAX || t.periodSeconds > UINT64_MAX) throw malformed("uint64 range");
      if (lifetime !== "UNTIL_TIMESTAMP" && t.validUntil !== 0n) throw inconsistent("validUntil without timestamp lifetime");

      const rootEpochRaw = await call(encodeFunctionData({ abi: DELEGATION_MANAGER_ABI, functionName: "rootEpoch", args: [root] }));
      if (rootEpochRaw instanceof RpcRevert) throw unexpectedRevert("rootEpoch");
      const rootEpoch = canonical(
        "rootEpoch",
        () => decodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "rootEpoch", data: rootEpochRaw }),
        (v) => encodeFunctionResult({ abi: DELEGATION_MANAGER_ABI, functionName: "rootEpoch", result: v }),
        rootEpochRaw,
      );
      // DelegationManager._isActive: a session is invalid once rootEpoch[root] != session.epoch (spec §11 revokeAll).
      const epochCurrent = sessionEpoch === rootEpoch;
      if (active && !epochCurrent) throw inconsistent("active session with superseded epoch");

      const session: SessionFacts = {
        sessionId,
        root,
        delegate,
        configId,
        settlementToken,
        actionMask: t.actionMask.toString(),
        actions,
        completionModeMask: t.completionModeMask,
        lifetime,
        validUntil: t.validUntil.toString(),
        active,
        sessionEpoch: sessionEpoch.toString(),
        rootEpoch: rootEpoch.toString(),
        epochCurrent,
        maxPerAtom: t.maxPerAtom.toString(),
        maxPerPeriod: t.maxPerPeriod.toString(),
        lifetimeCap: t.lifetimeCap.toString(),
        periodSeconds: t.periodSeconds.toString(),
        lifetimeSpent: lifetimeSpent.toString(),
        maxQuantity: t.maxQuantity.toString(),
        minGrossValue: t.minGrossValue.toString(),
        profileScope: lowerHex32(t.profileScope, "profileScope"),
        counterpartyScope: lowerAddress(t.counterpartyScope, "counterpartyScope"),
        objectScope: lowerHex32(t.objectScope, "objectScope"),
        // bytes32 on-chain; reported as the equivalent uint256 decimal string (core type UintString).
        assetScope: BigInt(lowerHex32(t.assetScope, "assetScope")).toString(),
      };
      await confirmBlock(rpc, block);
      return { found: true, session, evidence: evidence(block) };
    });
  }

  const pin = {
    deploymentId: deployment.deploymentId,
    protocolVersion: deployment.protocolVersion,
    chainId: deployment.chainId,
    configId: deployment.configId,
    atomCore: deployment.atomCore,
    delegationManager: deployment.delegationManager,
  };
  return Object.freeze({ deployment: Object.freeze(pin), getAtom, getSession });
}

