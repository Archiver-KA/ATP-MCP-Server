import { afterAll, describe, expect, it } from "vitest";
import { createViemChainReader, PINNED_DEPLOYMENT } from "../../src/adapters/chain/index.ts";
import { READ_METHODS, describeError } from "../../src/adapters/chain/rpc.ts";
import { expectAtpError } from "../helpers/chain-assert.ts";
import {
  ALL_FAKES,
  FORBIDDEN_METHOD_RE,
  TEST_DEPLOYMENT,
  activeAtom,
  buyerSession,
  createFakeChain,
  fixtureCode,
  id,
  type FakeChain,
} from "../helpers/chain-fake-rpc.ts";

const ATOM = id(0xa70);
const SESSION = id(0x5e55);

function setup(mutate?: (fake: FakeChain) => void, extra: { timeoutMs?: number; maxFinalizedAgeSec?: number } = {}) {
  const fake = createFakeChain();
  fake.atoms.set(ATOM, activeAtom());
  fake.sessions.set(SESSION, buyerSession());
  fake.rootEpochs.set("0x00000000000000000000000000000000000000b1", 4n);
  mutate?.(fake);
  const reader = createViemChainReader({ transport: fake.transport, deployment: TEST_DEPLOYMENT, now: () => fake.nowMs(), ...extra });
  return { fake, reader };
}

const both = [
  ["getAtom", (r: ReturnType<typeof setup>["reader"]) => r.getAtom(ATOM)],
  ["getSession", (r: ReturnType<typeof setup>["reader"]) => r.getSession(SESSION)],
] as const;

describe("deployment / chain identity", () => {
  it.each(both)("%s refuses a wrong chain id before any code or contract read", async (_n, read) => {
    const { fake, reader } = setup((f) => (f.chainId = 56));
    await expectAtpError(read(reader), "UNSUPPORTED_DEPLOYMENT", "CHAIN_ID_MISMATCH");
    expect(fake.count("eth_getCode")).toBe(0);
    expect(fake.count("eth_call")).toBe(0);
  });

  it.each([
    ["AtomCore", "getAtom"],
    ["IntentValidator", "getAtom"],
    ["ArbitrationCaseManager", "getAtom"],
    ["DelegationManager", "getSession"],
  ] as const)("refuses when %s runtime code differs from the pin (no contract call)", async (module, method) => {
    const { fake, reader } = setup((f) => {
      const code = fixtureCode(module);
      // Same length, one byte flipped.
      f.code.set(TEST_DEPLOYMENT.modules[module].address, `0x${code.slice(2, -2)}${code.endsWith("00") ? "01" : "00"}`);
    });
    await expectAtpError(method === "getAtom" ? reader.getAtom(ATOM) : reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "RUNTIME_HASH_MISMATCH");
    expect(fake.count("eth_call")).toBe(0);
  });

  it.each(both)("%s refuses empty code at the pinned address", async (_n, read) => {
    const { fake, reader } = setup((f) => {
      f.code.set(TEST_DEPLOYMENT.atomCore, "0x");
      f.code.set(TEST_DEPLOYMENT.delegationManager, "0x");
    });
    await expectAtpError(read(reader), "UNSUPPORTED_DEPLOYMENT", "RUNTIME_CODE_ABSENT");
    expect(fake.count("eth_call")).toBe(0);
  });

  it("refuses the REAL pin against fixture bytecode (verification is not weakened)", async () => {
    const fake = createFakeChain();
    const reader = createViemChainReader({ transport: fake.transport, now: () => fake.nowMs() });
    expect(reader.deployment).toEqual({
      deploymentId: "bsc-testnet-20261008",
      protocolVersion: "2.4.0",
      chainId: 97,
      configId: PINNED_DEPLOYMENT.configId,
      atomCore: PINNED_DEPLOYMENT.atomCore,
      delegationManager: PINNED_DEPLOYMENT.delegationManager,
    });
    await expectAtpError(reader.getAtom(ATOM), "UNSUPPORTED_DEPLOYMENT", "RUNTIME_HASH_MISMATCH");
    expect(fake.count("eth_call")).toBe(0);
  });

  it("refuses an AtomCore reporting another protocol version", async () => {
    const { reader } = setup((f) => (f.coreVersion = "2.4.1"));
    await expectAtpError(reader.getAtom(ATOM), "UNSUPPORTED_DEPLOYMENT", "PROTOCOL_VERSION_MISMATCH");
  });
});

describe("finality and staleness", () => {
  it.each(both)("%s refuses a finalized block older than the window, before any code read", async (_n, read) => {
    const { fake, reader } = setup();
    fake.nowMs = () => Number(fake.block.timestamp + 121n) * 1000;
    const err = await expectAtpError(read(reader), "STALE_STATE", "FINALIZED_BLOCK_STALE");
    expect(err.retrySafe).toBe(true);
    expect(fake.count("eth_getCode")).toBe(0);
    expect(fake.count("eth_call")).toBe(0);
  });

  it("accepts a block exactly at the 120 s window", async () => {
    const { fake, reader } = setup();
    fake.nowMs = () => Number(fake.block.timestamp + 120n) * 1000 + 999;
    await expect(reader.getAtom(ATOM)).resolves.toMatchObject({ found: true });
  });

  it("honours a configured window", async () => {
    const { fake, reader } = setup(undefined, { maxFinalizedAgeSec: 30 });
    fake.nowMs = () => Number(fake.block.timestamp + 31n) * 1000;
    await expectAtpError(reader.getAtom(ATOM), "STALE_STATE", "FINALIZED_BLOCK_STALE");
  });

  it("refuses a finalized block dated more than 30 s in the future", async () => {
    const { fake, reader } = setup();
    fake.nowMs = () => Number(fake.block.timestamp - 31n) * 1000;
    await expectAtpError(reader.getAtom(ATOM), "STALE_STATE", "FINALIZED_BLOCK_IN_FUTURE");
  });

  it.each(both)("%s refuses when the block at the observation number changed hash (reorg)", async (_n, read) => {
    const { fake, reader } = setup();
    fake.hashByNumber.set(fake.block.number, `0x${"77".repeat(32)}`);
    const err = await expectAtpError(read(reader), "STALE_STATE", "OBSERVATION_BLOCK_REPLACED");
    expect(err.retrySafe).toBe(true);
  });

  it("refuses a not-found answer too when the block was replaced", async () => {
    const { fake, reader } = setup((f) => f.atoms.clear());
    fake.hashByNumber.set(fake.block.number, `0x${"77".repeat(32)}`);
    await expectAtpError(reader.getAtom(ATOM), "STALE_STATE", "OBSERVATION_BLOCK_REPLACED");
  });

  it("refuses when the RPC has no finalized block", async () => {
    const { reader } = setup((f) => f.hooks.set("eth_getBlockByNumber", () => null));
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "FINALIZED_BLOCK_UNAVAILABLE");
  });
});

describe("transport failures", () => {
  const SECRET_URL = "https://rpc.example.invalid/v1/secret-api-key-123";

  it.each(both)("%s maps an RPC error to retry-safe DEPENDENCY_UNAVAILABLE without upstream text", async (_n, read) => {
    const { reader } = setup((f) =>
      f.hooks.set("eth_call", () => {
        throw Object.assign(new Error(`upstream exploded at ${SECRET_URL}`), { code: -32603, data: { url: SECRET_URL } });
      }),
    );
    const err = await expectAtpError(read(reader), "DEPENDENCY_UNAVAILABLE", "CHAIN_RPC_FAILED");
    expect(err.retrySafe).toBe(true);
    expect(JSON.stringify({ m: err.message, d: err.internalDetail })).not.toContain("secret-api-key");
    expect(err.internalDetail).not.toContain("example.invalid");
  });

  it("does not treat a non-revert RPC error on eth_call as not-found", async () => {
    const { reader } = setup((f) => {
      f.atoms.clear();
      f.hooks.set("eth_call", () => {
        throw Object.assign(new Error("header not found"), { code: -32000 });
      });
    });
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_RPC_FAILED");
  });

  it("maps an unexpected revert (Error(string)) to DEPENDENCY_UNAVAILABLE", async () => {
    const { fake, reader } = setup();
    // Error(string) "nope": selector 0x08c379a0 is the Solidity standard revert encoding.
    fake.callOverrides.set("AtomCore.atomStatus", () => ({
      revert:
        "0x08c379a0000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000046e6f706500000000000000000000000000000000000000000000000000000000",
    }));
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_UNEXPECTED_REVERT");
  });

  it.each(both)("%s times out a hung RPC with a retry-safe error", async (_n, read) => {
    const { reader } = setup((f) => f.hooks.set("eth_getCode", () => new Promise(() => undefined)), { timeoutMs: 100 });
    const started = Date.now();
    const err = await expectAtpError(read(reader), "DEPENDENCY_UNAVAILABLE", "CHAIN_RPC_TIMEOUT");
    expect(err.retrySafe).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("respects an AbortSignal fired mid-read", async () => {
    const controller = new AbortController();
    const { fake, reader } = setup((f) =>
      f.hooks.set("eth_getCode", () => {
        controller.abort();
        return new Promise(() => undefined);
      }),
    );
    await expectAtpError(reader.getAtom(ATOM, controller.signal), "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_ABORTED");
    expect(fake.count("eth_call")).toBe(0);
  });

  it.each(both)("%s issues zero RPC calls for an already-aborted signal", async (_n, read) => {
    const { fake, reader } = setup();
    const controller = new AbortController();
    controller.abort();
    const call = _n === "getAtom" ? reader.getAtom(ATOM, controller.signal) : reader.getSession(SESSION, controller.signal);
    await expectAtpError(call, "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_ABORTED");
    expect(fake.log).toHaveLength(0);
    void read;
  });

  it.each([
    ["a block without hash", "eth_getBlockByNumber", (): unknown => ({ number: "0x1", timestamp: "0x1" })],
    ["a non-hex block number", "eth_getBlockByNumber", (): unknown => ({ number: "12", hash: `0x${"1f".repeat(32)}`, timestamp: "0x1" })],
    ["a short block hash", "eth_getBlockByNumber", (): unknown => ({ number: "0x1", hash: "0x1234", timestamp: "0x1" })],
    ["a non-hex chain id", "eth_chainId", (): unknown => "97"],
    ["a non-string chain id", "eth_chainId", (): unknown => 97],
    ["odd-length code", "eth_getCode", (): unknown => "0x123"],
    ["non-string call result", "eth_call", (): unknown => 5],
    ["non-hex call result", "eth_call", (): unknown => "0xzz"],
  ] as const)("maps %s to CHAIN_RESPONSE_MALFORMED", async (_label, method, hook) => {
    const { reader } = setup((f) => f.hooks.set(method, hook));
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_MALFORMED");
  });

  it("describeError never carries URLs or configured secrets", () => {
    const err = Object.assign(new Error(`failed ${SECRET_URL}`), { code: -1, cause: new TypeError(SECRET_URL) });
    const detail = describeError(err, [SECRET_URL, "rpc.example.invalid"]);
    expect(detail).toBe("Error(-1)>TypeError");
  });
});

describe("input validation at the boundary", () => {
  const bad: readonly unknown[] = [
    "0x" + "A".repeat(64),
    "0x" + "a".repeat(63),
    "0x" + "a".repeat(65),
    "a".repeat(66),
    "",
    " 0x" + "a".repeat(64),
    123,
    null,
  ];
  it.each(bad)("rejects atomId %s with INVALID_INPUT and zero RPC calls", async (value) => {
    const { fake, reader } = setup();
    // An untyped caller: the boundary must not rely on the static Hex32 type (method bivariance allows this view).
    const untyped: { getAtom(atomId: unknown): Promise<unknown>; getSession(sessionId: unknown): Promise<unknown> } = reader;
    await expectAtpError(untyped.getAtom(value), "INVALID_INPUT", "ATOM_ID_INVALID");
    await expectAtpError(untyped.getSession(value), "INVALID_INPUT", "SESSION_ID_INVALID");
    expect(fake.log).toHaveLength(0);
  });

  it("rejects a malformed sessionId with INVALID_INPUT and zero RPC calls", async () => {
    const { fake, reader } = setup();
    await expectAtpError(reader.getSession("0x1234"), "INVALID_INPUT", "SESSION_ID_INVALID");
    expect(fake.log).toHaveLength(0);
  });
});

describe("construction (operator configuration)", () => {
  const fake = createFakeChain();
  it.each([
    ["http scheme", { rpcUrl: "http://rpc.example.invalid" }],
    ["userinfo", { rpcUrl: "https://user:pass@rpc.example.invalid" }],
    ["username only", { rpcUrl: "https://user@rpc.example.invalid" }],
    ["not a URL", { rpcUrl: "rpc.example.invalid" }],
    ["fragment", { rpcUrl: "https://rpc.example.invalid/#x" }],
    ["neither url nor transport", {}],
    ["both url and transport", { rpcUrl: "https://rpc.example.invalid", transport: fake.transport }],
    ["stale window too large", { transport: fake.transport, maxFinalizedAgeSec: 3600 }],
    ["stale window not integer", { transport: fake.transport, maxFinalizedAgeSec: 1.5 }],
    ["timeout too small", { transport: fake.transport, timeoutMs: 1 }],
    ["bad pin", { transport: fake.transport, deployment: { ...TEST_DEPLOYMENT, configId: `0x${"0".repeat(64)}` } }],
    ["pin with inconsistent atomCore", { transport: fake.transport, deployment: { ...TEST_DEPLOYMENT, atomCore: TEST_DEPLOYMENT.delegationManager } }],
  ] as const)("rejects %s", (_label, options) => {
    expect(() => createViemChainReader(options)).toThrow(/chain reader|chain deployment pin/);
  });

  it("accepts an https operator URL without performing any request at construction", () => {
    const reader = createViemChainReader({ rpcUrl: "https://rpc.example.invalid/v1/key" });
    expect(reader.deployment.chainId).toBe(97);
    expect(Object.keys(reader).sort()).toEqual(["deployment", "getAtom", "getSession"]);
    expect(Object.isFrozen(reader)).toBe(true);
  });
});

afterAll(() => {
  const methods = ALL_FAKES.flatMap((f) => f.methods());
  expect(methods.length).toBeGreaterThan(0);
  expect(methods.filter((m) => FORBIDDEN_METHOD_RE.test(m))).toEqual([]);
  const allowed: readonly string[] = READ_METHODS;
  expect(methods.filter((m) => !allowed.includes(m))).toEqual([]);
});
