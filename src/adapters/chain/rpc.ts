/**
 * Bounded read-only JSON-RPC access for the chain reader.
 *
 * - Exactly four methods can ever be sent (READ_METHODS); anything else is a
 *   programming error caught at the type level and again at runtime.
 * - Every request races a per-read deadline and the caller's AbortSignal.
 * - No retries inside the transport (a retry decision belongs to the caller;
 *   every read is retry-safe, so errors say so).
 * - Error detail never contains the RPC URL, the upstream message or body:
 *   internalDetail is built only from error class names and numeric codes.
 */
import { http, type Transport } from "viem";
import { AtpError } from "../../core/errors.ts";

export const READ_METHODS = ["eth_chainId", "eth_getBlockByNumber", "eth_getCode", "eth_call"] as const;
export type ReadMethod = (typeof READ_METHODS)[number];

export type RpcRequest = (method: ReadMethod, params: readonly unknown[]) => Promise<unknown>;

type TransportRequest = (args: { method: ReadMethod; params: readonly unknown[] }) => Promise<unknown>;

/** Validates operator config. Throws plain Error at construction time (never request-time). */
export function assertOperatorRpcUrl(rpcUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rpcUrl);
  } catch {
    throw new Error("chain reader: rpcUrl is not a valid URL");
  }
  if (url.protocol !== "https:") throw new Error("chain reader: rpcUrl must use https");
  if (url.username !== "" || url.password !== "") throw new Error("chain reader: rpcUrl must not contain userinfo");
  if (url.hash !== "") throw new Error("chain reader: rpcUrl must not contain a fragment");
  return url;
}

export function createHttpReadTransport(rpcUrl: string, timeoutMs: number): Transport {
  assertOperatorRpcUrl(rpcUrl);
  return http(rpcUrl, {
    timeout: timeoutMs,
    retryCount: 0,
    batch: false,
    // An operator-pinned origin only: never follow a redirect to another host.
    fetchOptions: { redirect: "error", credentials: "omit" },
    methods: { include: [...READ_METHODS] },
  });
}

/** Builds the transport's request function once, with retries disabled. */
export function bindTransport(transport: Transport, timeoutMs: number): TransportRequest {
  const built = transport({ retryCount: 0, timeout: timeoutMs });
  return (args) => built.request({ method: args.method, params: args.params });
}

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

/** Class-name chain plus numeric codes only; any URL-like token is stripped as a second guard. */
export function describeError(error: unknown, secrets: readonly string[] = []): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth += 1) {
    if (typeof current === "object") {
      const name =
        current instanceof Error ? current.name : typeof current.constructor === "function" ? current.constructor.name : "Object";
      const code = "code" in current && typeof current.code === "number" ? `(${String(current.code)})` : "";
      parts.push(`${/^[A-Za-z0-9_]{1,64}$/.test(name) ? name : "Error"}${code}`);
      current = "cause" in current ? current.cause : undefined;
    } else {
      parts.push(typeof current);
      current = undefined;
    }
  }
  let detail = parts.join(">");
  for (const secret of secrets) if (secret !== "") detail = detail.split(secret).join("[redacted]");
  return detail.replace(URL_RE, "[redacted-url]").slice(0, 300);
}

export interface ReadScope {
  readonly signal: AbortSignal;
  /** Set when the scope ended because of the deadline (vs the caller's signal). */
  timedOut(): boolean;
  dispose(): void;
}

/** One deadline per logical read, linked to the caller's signal. */
export function openReadScope(timeoutMs: number, callerSignal: AbortSignal | undefined): ReadScope {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = (): void => controller.abort();
  if (callerSignal !== undefined) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onAbort);
    },
  };
}

function abortedError(scope: ReadScope): AtpError {
  return scope.timedOut()
    ? new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_RPC_TIMEOUT", { retrySafe: true })
    : new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_READ_ABORTED", { retrySafe: true });
}

/** A JSON-RPC error that carried revert data (an `eth_call` that reverted). */
export class RpcRevert {
  readonly data: `0x${string}`;
  constructor(data: `0x${string}`) {
    this.data = data;
  }
}

/** At least a 4-byte selector, whole bytes, lowercase. */
function isRevertData(value: string): value is `0x${string}` {
  return /^0x[0-9a-f]{8}(?:[0-9a-f]{2})*$/.test(value);
}

/**
 * Finds revert data in a transport error. Only JSON-RPC code 3 ("execution
 * reverted", EIP-1474) or a -32000/-32015 error whose data is hex is accepted;
 * anything else is a transport failure, never "not found".
 */
function findRevertData(error: unknown): `0x${string}` | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && typeof current === "object" && current !== null; depth += 1) {
    const code = "code" in current ? current.code : undefined;
    const data = "data" in current ? current.data : undefined;
    if (code === 3 || code === -32000 || code === -32015) {
      const lower = typeof data === "string" ? data.toLowerCase() : "";
      if (isRevertData(lower)) return lower;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return undefined;
}

export function createRpc(request: TransportRequest, secrets: readonly string[]) {
  const allowed: ReadonlySet<string> = new Set(READ_METHODS);
  return function rpcFor(scope: ReadScope): RpcRequest {
    return async (method, params) => {
      if (!allowed.has(method)) {
        throw new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_METHOD_NOT_ALLOWED");
      }
      if (scope.signal.aborted) throw abortedError(scope);
      let onAbort: (() => void) | undefined;
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(abortedError(scope));
        scope.signal.addEventListener("abort", onAbort, { once: true });
      });
      try {
        return await Promise.race([request({ method, params: [...params] }), aborted]);
      } catch (error) {
        if (error instanceof AtpError) throw error;
        if (scope.signal.aborted) throw abortedError(scope);
        if (method === "eth_call") {
          const data = findRevertData(error);
          if (data !== undefined) return new RpcRevert(data);
        }
        throw new AtpError("DEPENDENCY_UNAVAILABLE", "CHAIN_RPC_FAILED", {
          retrySafe: true,
          internalDetail: `${method}:${describeError(error, secrets)}`,
        });
      } finally {
        if (onAbort !== undefined) scope.signal.removeEventListener("abort", onAbort);
        aborted.catch(() => undefined);
      }
    };
  };
}
