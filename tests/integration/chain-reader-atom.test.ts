import { afterAll, describe, expect, it } from "vitest";
import { encodeErrorResult, encodeFunctionResult, toHex } from "viem";
import { ATOM_CORE_ABI } from "../../src/adapters/chain/abi.ts";
import { ATOM_READ_MODULES } from "../../src/adapters/chain/deployment.ts";
import { createViemChainReader } from "../../src/adapters/chain/index.ts";
import { READ_METHODS } from "../../src/adapters/chain/rpc.ts";
import { expectAtpError } from "../helpers/chain-assert.ts";
import {
  ALL_FAKES,
  CONFIG_ID,
  FOREIGN_CONFIG_ID,
  FORBIDDEN_METHOD_RE,
  TEST_DEPLOYMENT,
  activeAtom,
  createFakeChain,
  id,
  type FakeChain,
} from "../helpers/chain-fake-rpc.ts";

const ATOM = id(0xa70);

function setup(mutate?: (fake: FakeChain) => void) {
  const fake = createFakeChain();
  mutate?.(fake);
  const reader = createViemChainReader({ transport: fake.transport, deployment: TEST_DEPLOYMENT, now: () => fake.nowMs() });
  return { fake, reader };
}

describe("ChainReader.getAtom — happy paths", () => {
  it("reports the bytes32 assetId verbatim as lowercase 32-byte hex (never a decimal)", async () => {
    const assetId = `0x${"f".repeat(63)}e` as const;
    const { reader } = setup((f) => f.atoms.set(ATOM, activeAtom({ assetId })));
    const obs = await reader.getAtom(ATOM);
    expect(obs.found).toBe(true);
    if (!obs.found) return;
    expect(obs.atom.assetId).toBe(assetId);
  });

  const nonFinalStates = [
    { ordinal: 0, name: "PENDING_ACCEPTANCE", disputeOpened: false },
    { ordinal: 1, name: "PENDING_REACCEPTANCE", disputeOpened: false },
    { ordinal: 2, name: "ACTIVE", disputeOpened: false },
    { ordinal: 3, name: "DISPUTED", disputeOpened: true },
  ] as const;

  for (const s of nonFinalStates) {
    it(`reads a ${s.name} Atom at the verified finalized block`, async () => {
      const { fake, reader } = setup((f) =>
        f.atoms.set(ATOM, activeAtom({ state: s.ordinal, disputeOpened: s.disputeOpened, openedBy: s.disputeOpened ? "0x00000000000000000000000000000000000000b1" : `0x${"0".repeat(40)}` })),
      );
      const obs = await reader.getAtom(ATOM);
      expect(obs.found).toBe(true);
      if (!obs.found) return;
      expect(obs.atom).toEqual({
        atomId: ATOM,
        state: s.name,
        terminalOutcome: "NONE",
        configId: CONFIG_ID,
        completionMode: "ROOT_OR_DELEGATE",
        rootBuyer: "0x00000000000000000000000000000000000000b1",
        rootSeller: "0x00000000000000000000000000000000000000c1",
        objectRef: id(0x0b1ec7),
        assetId: id(0xa55e7),
        quantity: "3",
        disputeOpeningMode: "EITHER_ROOT",
        disputeOpened: s.disputeOpened,
        finalized: false,
        finalizationRoute: "NONE",
        finalizedBy: null,
        finalizedAt: null,
        sellerShareBps: null,
      });
      expect(obs.evidence).toEqual({
        source: "ATP_CHAIN_READ",
        chainId: 97,
        deploymentId: "bsc-testnet-20261008",
        protocolVersion: "2.4.0",
        configId: CONFIG_ID,
        blockNumber: fake.block.number.toString(),
        blockHash: fake.block.hash,
        blockTimestamp: fake.block.timestamp.toString(),
        finality: "FINALIZED",
        runtimeVerified: true,
      });
    });
  }

  it("reads a FINALIZED Atom with route, outcome, finalizer, time and seller share", async () => {
    const { reader } = setup((f) =>
      f.atoms.set(
        ATOM,
        activeAtom({
          state: 4,
          outcome: 3,
          route: 6,
          disputeOpened: true,
          openedBy: "0x00000000000000000000000000000000000000c1",
          finalizedBy: "0x00000000000000000000000000000000000000ee",
          finalizedAt: 1_794_400_000n,
          sellerShareBps: 4_000,
          decisionHash: id(0xdec),
        }),
      ),
    );
    const obs = await reader.getAtom(ATOM);
    expect(obs.found).toBe(true);
    if (!obs.found) return;
    expect(obs.atom).toMatchObject({
      state: "FINALIZED",
      terminalOutcome: "SPLIT",
      finalized: true,
      finalizationRoute: "DISPUTE_BUYER_SELLER",
      finalizedBy: "0x00000000000000000000000000000000000000ee",
      finalizedAt: "1794400000",
      sellerShareBps: 4000,
      disputeOpened: true,
    });
  });

  it("pins every read to the finalized block number and re-confirms its hash last", async () => {
    const { fake, reader } = setup((f) => f.atoms.set(ATOM, activeAtom()));
    await reader.getAtom(ATOM);
    const tag = toHex(fake.block.number);
    const codeCalls = fake.log.filter((e) => e.method === "eth_getCode");
    expect(codeCalls.map((e) => e.params)).toEqual(
      ATOM_READ_MODULES.map((m) => [TEST_DEPLOYMENT.modules[m].address, tag]),
    );
    for (const e of fake.log.filter((x) => x.method === "eth_call")) {
      expect(e.params[1]).toBe(tag);
      expect(e.params[0]).toMatchObject({ to: TEST_DEPLOYMENT.atomCore });
    }
    expect(fake.count("eth_call")).toBe(3);
    const last = fake.log.at(-1);
    expect(last).toEqual({ method: "eth_getBlockByNumber", params: [tag, false] });
    expect(fake.log[0]?.params[0] === "finalized" || fake.log[1]?.params[0] === "finalized").toBe(true);
  });

  it("caches code verification only for the identical block and re-verifies on a new finalized block", async () => {
    const { fake, reader } = setup((f) => f.atoms.set(ATOM, activeAtom()));
    await reader.getAtom(ATOM);
    await reader.getAtom(ATOM);
    expect(fake.count("eth_getCode")).toBe(ATOM_READ_MODULES.length);
    fake.block = { ...fake.block, number: fake.block.number + 1n, hash: `0x${"2e".repeat(32)}` };
    await reader.getAtom(ATOM);
    expect(fake.count("eth_getCode")).toBe(ATOM_READ_MODULES.length * 2);
    // An upgrade between blocks is noticed at the next block.
    fake.code.set(TEST_DEPLOYMENT.atomCore, "0x6000");
    fake.block = { ...fake.block, number: fake.block.number + 1n, hash: `0x${"3d".repeat(32)}` };
    await expectAtpError(reader.getAtom(ATOM), "UNSUPPORTED_DEPLOYMENT", "RUNTIME_HASH_MISMATCH");
  });
});

describe("ChainReader.getAtom — not found and fail-closed decoding", () => {
  it("returns found:false with evidence for an unknown Atom (AtomNotFound revert)", async () => {
    const { fake, reader } = setup();
    const obs = await reader.getAtom(ATOM);
    expect(obs).toEqual({ found: false, atomId: ATOM, evidence: expect.objectContaining({ blockHash: fake.block.hash, runtimeVerified: true }) });
  });

  it("does not treat an AtomNotFound for a different id as not-found", async () => {
    const { fake, reader } = setup((f) => f.atoms.set(ATOM, activeAtom()));
    fake.callOverrides.set("AtomCore.atomStatus", () => ({
      revert: encodeErrorResult({ abi: ATOM_CORE_ABI, errorName: "AtomNotFound", args: [id(0x999)] }),
    }));
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_UNEXPECTED_REVERT");
  });

  it("refuses an existing Atom under a foreign configId without reading its receipt", async () => {
    const { fake, reader } = setup((f) => f.atoms.set(ATOM, activeAtom({ configId: FOREIGN_CONFIG_ID })));
    await expectAtpError(reader.getAtom(ATOM), "UNSUPPORTED_DEPLOYMENT", "ATOM_CONFIG_NOT_PINNED");
    expect(fake.count("eth_call")).toBe(2);
  });

  it.each([
    ["state", { state: 5 }, "UNKNOWN_ATOM_STATE"],
    ["outcome", { outcome: 6 }, "UNKNOWN_TERMINAL_OUTCOME"],
    ["completion mode", { completionMode: 3 }, "UNKNOWN_COMPLETION_MODE"],
    ["opening mode", { openingMode: 3 }, "UNKNOWN_DISPUTE_OPENING_MODE"],
    ["finalization route", { state: 4, outcome: 1, route: 10, finalizedBy: "0x00000000000000000000000000000000000000ee", finalizedAt: 5n }, "UNKNOWN_FINALIZATION_ROUTE"],
  ] as const)("fails closed on an out-of-range %s ordinal", async (_label, overrides, reason) => {
    const { reader } = setup((f) => f.atoms.set(ATOM, activeAtom(overrides)));
    await expectAtpError(reader.getAtom(ATOM), "UNSUPPORTED_DEPLOYMENT", reason);
  });

  it("rejects a non-canonical ABI word (dirty uint8 padding)", async () => {
    const { fake, reader } = setup((f) => f.atoms.set(ATOM, activeAtom()));
    const good = encodeFunctionResult({ abi: ATOM_CORE_ABI, functionName: "atomStatus", result: [2, 0, CONFIG_ID, 1] });
    fake.callOverrides.set("AtomCore.atomStatus", () => `0x${"00".repeat(30)}0102${good.slice(66)}`);
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_MALFORMED");
  });

  it("rejects truncated return data", async () => {
    const { fake, reader } = setup((f) => f.atoms.set(ATOM, activeAtom()));
    fake.callOverrides.set("AtomCore.atomStatus", () => "0x0000");
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_MALFORMED");
  });

  it.each([
    ["finalization fields on a non-finalized Atom", { route: 1 }],
    ["FINALIZED without an outcome", { state: 4, outcome: 0, route: 1, finalizedBy: "0x00000000000000000000000000000000000000ee", finalizedAt: 5n }],
    ["FINALIZED without a finalizer", { state: 4, outcome: 1, route: 1, finalizedAt: 5n }],
    ["a zero root", { rootSeller: `0x${"0".repeat(40)}` }],
    ["a dispute under a non-opening mode", { state: 3, disputeOpened: true, openingMode: 1 }],
  ] as const)("fails closed on an inconsistent projection: %s", async (_label, overrides) => {
    const { reader } = setup((f) => f.atoms.set(ATOM, activeAtom(overrides)));
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INCONSISTENT");
  });

  it("fails closed when atomStatus and receiptData disagree on existence", async () => {
    const { fake, reader } = setup();
    fake.callOverrides.set("AtomCore.receiptData", () =>
      encodeFunctionResult({
        abi: ATOM_CORE_ABI,
        functionName: "receiptData",
        result: {
          atomId: ATOM, configId: CONFIG_ID, rootBuyer: `0x${"0".repeat(40)}`, rootSeller: `0x${"0".repeat(40)}`,
          objectRef: id(0), assetId: id(0), quantity: 0n, openingMode: 0, disputeOpened: false,
          openedBy: `0x${"0".repeat(40)}`, route: 0, finalizedBy: `0x${"0".repeat(40)}`, outcome: 0, sellerShareBps: 0,
          decisionHash: id(0), evidenceHash: id(0), resolutionId: id(0), caseNonce: 0n, finalizedAt: 0n,
          caseTraceSequence: 0n, caseTraceRoot: id(0), finalized: false,
        },
      }),
    );
    await expectAtpError(reader.getAtom(ATOM), "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INCONSISTENT");
  });
});

afterAll(() => {
  const methods = ALL_FAKES.flatMap((f) => f.methods());
  expect(methods.length).toBeGreaterThan(0);
  expect(methods.filter((m) => FORBIDDEN_METHOD_RE.test(m))).toEqual([]);
  const allowed: readonly string[] = READ_METHODS;
  expect(methods.filter((m) => !allowed.includes(m))).toEqual([]);
});
